import type { DriveItem } from "@microsoft/microsoft-graph-types";
import { z } from "zod";
import { GRAPH_ORIGIN } from "./auth.js";
import { boundedBytes } from "./http-body.js";
import { isGraphId } from "./policy.js";
import {
  type DocumentReader,
  type ItemRef,
  ProviderError as GraphError,
  ProviderLimitError as GraphLimitError,
  type Snapshot,
} from "./provider.js";

export {
  ProviderError as GraphError,
  ProviderLimitError as GraphLimitError,
} from "./provider.js";
export type { ItemRef, Snapshot } from "./provider.js";

const id = z.string().refine(isGraphId);
const facet = z.record(z.string(), z.unknown()).nullable().optional();
const itemSchema = z.object({
  id,
  name: z.string().max(255),
  size: z.number().int().nonnegative().nullable().optional(),
  eTag: z.string().min(1).max(512).nullable().optional(),
  webUrl: z.unknown().optional(),
  file: facet,
  folder: facet,
  root: facet,
  package: facet,
  remoteItem: facet,
  deleted: facet,
  parentReference: z
    .object({ id: id.nullable().optional(), driveId: id.nullable().optional() })
    .nullable()
    .optional(),
});
const pageSchema = z.object({
  value: z.array(z.object({ id })).max(64),
  "@odata.nextLink": z.string().max(8192).optional(),
});

function itemUrl(
  ref: ItemRef,
  suffix: "" | "/children" | "/content" = "",
): URL {
  if (!isGraphId(ref.drive_id) || !isGraphId(ref.item_id))
    throw new GraphError();
  return new URL(
    `/v1.0/drives/${ref.drive_id}/items/${ref.item_id}${suffix}`,
    GRAPH_ORIGIN,
  );
}

const fields =
  "id,name,size,eTag,webUrl,file,folder,root,package,remoteItem,deleted,parentReference";
const MAX_ANCESTORS = 24;
export const MAX_RESOLVE_REQUESTS = MAX_ANCESTORS + 2;
const MAX_GRAPH_REQUESTS = 240;
export const MAX_FOLDER_PAGES = 4;

type GraphItem = z.infer<typeof itemSchema>;

function stamp(item: GraphItem): readonly unknown[] {
  return [
    item.id,
    item.name,
    item.eTag,
    item.size,
    Boolean(item.folder),
    Boolean(item.root),
    item.file?.mimeType,
    item.parentReference?.driveId,
    item.parentReference?.id,
  ];
}

export class GraphReader implements DocumentReader {
  readonly maxResolveRequests = MAX_RESOLVE_REQUESTS;
  readonly maxFolderPages = MAX_FOLDER_PAGES;
  readonly budgetLimit = "graph_budget" as const;

  resolveCost(depth: number): number {
    return depth === 0 ? 1 : depth + 2;
  }

  private remaining = MAX_GRAPH_REQUESTS;

  constructor(
    private readonly token: string,
    private readonly downloadHosts: ReadonlySet<string>,
    private readonly signal: AbortSignal,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  get requestsLeft(): number {
    return this.remaining;
  }

  private async get(url: URL, authorized: boolean): Promise<Response> {
    if (authorized && url.origin !== GRAPH_ORIGIN) throw new GraphError();
    this.signal.throwIfAborted();
    if (this.remaining === 0) throw new GraphLimitError("graph_budget");
    this.remaining--;
    return this.fetcher(url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: this.signal,
      headers: authorized ? { Authorization: `Bearer ${this.token}` } : {},
    });
  }

  private async json(url: URL): Promise<unknown> {
    const response = await this.get(url, true);
    if (response.status !== 200) {
      void response.body?.cancel().catch((): void => {});
      throw new GraphError([403, 404, 410].includes(response.status));
    }
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await boundedBytes(response, 256 * 1024),
      ),
    );
  }

  private citation(item: GraphItem): string {
    if (typeof item.webUrl !== "string" || item.webUrl.length > 4096) return "";
    const url = URL.parse(item.webUrl);
    if (
      url?.protocol !== "https:" ||
      !this.downloadHosts.has(url.hostname) ||
      url.port ||
      url.username ||
      url.password ||
      /[?#]/.test(url.href)
    )
      return "";
    try {
      const path = url.pathname.split("/").slice(1).map(decodeURIComponent);
      if (
        path.at(-1) !== item.name ||
        path.some((part) => !part || /[/\\:]/.test(part) || /^_/.test(part))
      )
        return "";
      return url.href;
    } catch {
      return "";
    }
  }

  private async item(ref: ItemRef): Promise<GraphItem> {
    const url = itemUrl(ref);
    url.searchParams.set("$select", fields);
    const item = itemSchema.parse(await this.json(url)) satisfies {
      [K in "id" | "name" | "size" | "eTag"]?: DriveItem[K] | undefined;
    };
    if (
      item.id !== ref.item_id ||
      item.remoteItem ||
      item.deleted ||
      item.package ||
      Boolean(item.folder) === Boolean(item.file) ||
      (item.root
        ? !item.folder ||
          item.parentReference?.id != null ||
          (item.parentReference?.driveId != null &&
            item.parentReference.driveId !== ref.drive_id)
        : item.parentReference?.driveId !== ref.drive_id ||
          !item.parentReference.id)
    ) {
      throw new GraphError(true);
    }
    return item;
  }

  async resolve(
    ref: ItemRef,
    maxAncestors: number = MAX_ANCESTORS,
  ): Promise<Snapshot> {
    const item = await this.item(ref);
    const ancestors: string[] = [];
    const chain = [item];
    let node = item;
    while (!node.root) {
      const parent = node.parentReference?.id;
      if (
        !parent ||
        parent === ref.item_id ||
        ancestors.includes(parent) ||
        ancestors.length >= maxAncestors
      ) {
        throw new GraphError(true);
      }
      node = await this.item({ drive_id: ref.drive_id, item_id: parent });
      if (!node.folder) throw new GraphError(true);
      ancestors.push(parent);
      chain.push(node);
    }
    const url = this.citation(item);
    if (ancestors.length > 0) {
      // The leaf can change while its parents are being read.
      const latest = await this.item(ref);
      if (
        JSON.stringify(stamp(latest)) !== JSON.stringify(stamp(item)) ||
        this.citation(latest) !== url
      )
        throw new GraphError(true);
    }
    return {
      target: {
        drive_id: ref.drive_id,
        item_id: ref.item_id,
        kind: item.folder ? "folder" : "file",
        name: item.name,
        ancestors,
        ancestor_names: chain.slice(1).map((entry) => entry.name),
        ...(typeof item.file?.mimeType === "string"
          ? { mime_type: item.file.mimeType }
          : {}),
        external: false,
        ...(item.size != null ? { size_bytes: item.size } : {}),
      },
      version: item.eTag ?? null,
      url,
      stamp: JSON.stringify([chain.map(stamp), url]),
    };
  }

  async *children(ref: ItemRef): AsyncGenerator<string> {
    const endpoint = itemUrl(ref, "/children");
    endpoint.searchParams.set("$select", "id");
    endpoint.searchParams.set("$top", "16");
    let url = endpoint;
    const visited = new Set<string>();
    for (let pages = 0; pages < MAX_FOLDER_PAGES; pages++) {
      if (visited.has(url.href)) throw new GraphError();
      visited.add(url.href);
      const page = pageSchema.parse(await this.json(url));
      for (const entry of page.value) yield entry.id;
      if (!page["@odata.nextLink"]) return;
      url = new URL(page["@odata.nextLink"]);
      if (
        url.origin !== GRAPH_ORIGIN ||
        url.pathname !== endpoint.pathname ||
        url.username ||
        url.password ||
        url.hash ||
        [...url.searchParams.keys()].some(
          (key) => !["$select", "$top", "$skiptoken", "$skip"].includes(key),
        )
      ) {
        throw new GraphError();
      }
    }
    throw new GraphLimitError("page_limit");
  }

  async content(
    ref: ItemRef,
    limit: number,
    beforeSignedDownload: () => Promise<void>,
  ): Promise<Uint8Array<ArrayBuffer>> {
    let response = await this.get(itemUrl(ref, "/content"), true);
    if (response.status === 302) {
      const location = response.headers.get("location");
      void response.body?.cancel().catch((): void => {});
      if (!location || location.length > 8192) throw new GraphError();
      const url = new URL(location);
      if (
        url.protocol !== "https:" ||
        !this.downloadHosts.has(url.hostname) ||
        url.port ||
        url.username ||
        url.password ||
        url.hash
      )
        throw new GraphError();
      await beforeSignedDownload();
      response = await this.get(url, false);
    }
    if (response.status !== 200 || response.headers.has("content-range")) {
      void response.body?.cancel().catch((): void => {});
      throw new GraphError();
    }
    return boundedBytes(response, limit);
  }
}
