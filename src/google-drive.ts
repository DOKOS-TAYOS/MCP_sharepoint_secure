import { z } from "zod";
import type { GoogleMcpClient } from "./google-mcp.js";
import { isGoogleId } from "./policy.js";
import {
  type DocumentReader,
  type ItemRef,
  ProviderError,
  ProviderLimitError,
  type Snapshot,
} from "./provider.js";
import { isFilterName, isMimeType } from "./restrictions.js";

const FOLDER = "application/vnd.google-apps.folder";
const MY_DRIVE = "my-drive";
const MAX_ANCESTORS = 24;
const id = z.string().refine(isGoogleId);
const fileSchema = z.object({
  id,
  title: z.string().refine(isFilterName),
  mimeType: z.string().refine(isMimeType),
  parentId: id.optional(),
  sharedDriveId: id.optional(),
  fileSize: z
    .string()
    .regex(/^[0-9]{1,16}$/)
    .optional(),
  owner: z.string().max(320).optional(),
  visibility: z.string().max(64).optional(),
  sharedWithMeTime: z.string().max(64).optional(),
  trashed: z.boolean().optional(),
  etag: z.string().min(1).max(512).optional(),
  shortcutDetails: z.unknown().optional(),
  downloadRestriction: z
    .object({
      restrictedReader: z.boolean().optional(),
      restrictedWriter: z.boolean().optional(),
    })
    .optional(),
});
const permissionSchema = z.object({
  permissions: z
    .array(
      z.object({
        type: z.string().max(64),
        role: z.string().max(64),
        emailAddress: z.string().max(320).optional(),
        pendingOwner: z.boolean().optional(),
        view: z.string().max(64).optional(),
      }),
    )
    .max(256),
});
const pageSchema = z.object({
  files: z.array(z.object({ id })).max(64).optional(),
  nextPageToken: z.string().min(1).max(8192).optional(),
});
const sharedDriveSchema = z.object({
  id,
  capabilities: z
    .object({ canDownloadFiles: z.boolean().optional() })
    .optional(),
  restrictions: z
    .object({ copyRequiresWriterPermission: z.boolean().optional() })
    .optional(),
});
const contentSchema = z.object({
  id,
  title: z.string().refine(isFilterName),
  mimeType: z.string().refine(isMimeType),
  content: z.string(),
});

type DriveFile = z.infer<typeof fileSchema>;
type Sharing = "private" | "shared" | undefined;

function normalizedEmail(value: string | undefined): string | undefined {
  return value?.toLowerCase();
}

function stamp(file: DriveFile, sharing: Sharing): readonly unknown[] {
  return [
    file.id,
    file.title,
    file.mimeType,
    file.parentId,
    file.sharedDriveId,
    file.fileSize,
    file.etag,
    file.trashed,
    file.owner,
    file.visibility,
    file.sharedWithMeTime,
    file.downloadRestriction,
    sharing,
  ];
}

function textMime(value: string): boolean {
  return ["text/plain", "text/csv", "application/csv"].includes(value);
}

function safeId(value: string): void {
  if (!isGoogleId(value) || value === "root") throw new ProviderError(true);
}

/** Map documented Drive MCP metadata to the shared, conservative policy model. */
export class GoogleDriveReader implements DocumentReader {
  readonly maxFolderPages = 4;
  readonly budgetLimit = "provider_budget" as const;
  private personalRoot: string | undefined;

  constructor(
    private readonly client: GoogleMcpClient,
    private readonly verifiedEmail: string,
    private readonly checkSharing: boolean,
  ) {}

  get requestsLeft(): number {
    return this.client.requestsLeft;
  }

  get maxResolveRequests(): number {
    return this.resolveCost(MAX_ANCESTORS);
  }

  resolveCost(depth: number): number {
    // Includes a possible root-alias lookup and the second leaf observation.
    return (depth + 2) * (this.checkSharing ? 2 : 1) + 1;
  }

  private async item(fileId: string): Promise<DriveFile> {
    const file = fileSchema.parse(
      await this.client.call("get_file_metadata", {
        fileId,
        excludeContentSnippets: true,
        includeRichMetadata: this.checkSharing,
      }),
    );
    if (
      (fileId !== "root" && file.id !== fileId) ||
      file.id === "root" ||
      file.trashed === true ||
      file.sharedDriveId === MY_DRIVE ||
      file.shortcutDetails != null ||
      file.mimeType === "application/vnd.google-apps.shortcut" ||
      file.mimeType === "application/vnd.google-apps.project"
    )
      throw new ProviderError(true);
    return file;
  }

  async rootId(): Promise<string> {
    if (this.personalRoot !== undefined) return this.personalRoot;
    const root = await this.item("root");
    if (
      root.mimeType !== FOLDER ||
      root.parentId !== undefined ||
      root.sharedDriveId !== undefined ||
      normalizedEmail(root.owner) !== normalizedEmail(this.verifiedEmail)
    )
      throw new ProviderError(true);
    this.personalRoot = root.id;
    return root.id;
  }

  private async sharing(
    file: DriveFile,
    sharedDrive: boolean,
  ): Promise<Sharing> {
    if (!this.checkSharing) return undefined;
    if (
      sharedDrive ||
      file.sharedWithMeTime ||
      (file.owner &&
        normalizedEmail(file.owner) !== normalizedEmail(this.verifiedEmail)) ||
      ["PUBLIC", "UNLISTED", "PUBLIC_TO_DOMAIN", "UNLISTED_TO_DOMAIN"].includes(
        file.visibility ?? "",
      )
    )
      return "shared";
    if (
      file.visibility !== "PRIVATE" ||
      !file.owner ||
      normalizedEmail(file.owner) !== normalizedEmail(this.verifiedEmail)
    )
      return undefined;
    const result = await this.client
      .call("get_file_permissions", { fileId: file.id })
      .catch((error: unknown): undefined => {
        if (error instanceof ProviderError && error.unavailable)
          return undefined;
        throw error;
      });
    if (result === undefined) return undefined;
    const { permissions } = permissionSchema.parse(result);
    if (permissions.length > 1) return "shared";
    const sole = permissions[0];
    if (
      sole?.type === "user" &&
      sole.role === "owner" &&
      sole.pendingOwner !== true &&
      !sole.view &&
      normalizedEmail(sole.emailAddress) === normalizedEmail(this.verifiedEmail)
    )
      return "private";
    if (sole && ["group", "domain", "anyone"].includes(sole.type))
      return "shared";
    return undefined;
  }

  async resolve(ref: ItemRef, maxAncestors = MAX_ANCESTORS): Promise<Snapshot> {
    safeId(ref.drive_id);
    safeId(ref.item_id);
    const item = await this.item(ref.item_id);
    const sharedDrive = ref.drive_id !== MY_DRIVE;
    const root = sharedDrive ? ref.drive_id : await this.rootId();
    const drive = sharedDrive
      ? sharedDriveSchema.parse(
          await this.client.call("get_shared_drive_metadata", {
            sharedDriveId: root,
          }),
        )
      : undefined;
    if (drive && drive.id !== root) throw new ProviderError(true);
    function sameDrive(file: DriveFile): boolean {
      return sharedDrive
        ? file.sharedDriveId === root ||
            (file.id === root && file.sharedDriveId === undefined)
        : file.sharedDriveId === undefined;
    }
    const chain = [item];
    const sharing = [await this.sharing(item, sharedDrive)];
    const seen = new Set([item.id]);
    let node = item;
    while (node.id !== root) {
      const parent = node.parentId;
      if (
        !sameDrive(node) ||
        !parent ||
        parent === "root" ||
        seen.has(parent) ||
        chain.length > maxAncestors ||
        chain.length > MAX_ANCESTORS
      )
        throw new ProviderError(true);
      node = await this.item(parent);
      if (node.mimeType !== FOLDER) throw new ProviderError(true);
      seen.add(node.id);
      chain.push(node);
      sharing.push(await this.sharing(node, sharedDrive));
    }
    if (
      !sameDrive(node) ||
      node.parentId !== undefined ||
      node.mimeType !== FOLDER
    )
      throw new ProviderError(true);
    const latest = await this.item(item.id);
    const latestSharing = await this.sharing(latest, sharedDrive);
    if (
      JSON.stringify(stamp(latest, latestSharing)) !==
      JSON.stringify(stamp(item, sharing[0]))
    )
      throw new ProviderError(true);
    const aggregate = sharing.includes("shared")
      ? "shared"
      : sharing.every((value) => value === "private")
        ? "private"
        : undefined;
    const size =
      item.fileSize === undefined ? undefined : Number(item.fileSize);
    if (size !== undefined && !Number.isSafeInteger(size))
      throw new ProviderError(true);
    // Construct a canonical view link; never expose upstream URLs or resource keys.
    const url = `https://drive.google.com/open?id=${item.id}`;
    return {
      target: {
        provider: "google_drive",
        drive_id: ref.drive_id,
        item_id: item.id,
        kind: item.mimeType === FOLDER ? "folder" : "file",
        name: item.title,
        mime_type: item.mimeType,
        ancestors: chain.slice(1).map((file) => file.id),
        ancestor_names: chain.slice(1).map((file) => file.title),
        external: false,
        ...(aggregate ? { sharing: aggregate } : {}),
        ...(size === undefined ? {} : { size_bytes: size }),
      },
      version:
        textMime(item.mimeType) &&
        !item.downloadRestriction?.restrictedReader &&
        !item.downloadRestriction?.restrictedWriter &&
        (!drive ||
          (drive.capabilities?.canDownloadFiles === true &&
            !drive.restrictions?.copyRequiresWriterPermission))
          ? (item.etag ?? null)
          : null,
      url,
      stamp: JSON.stringify([
        chain.map((file, i) => stamp(file, sharing[i])),
        drive ?? null,
      ]),
    };
  }

  async *children(ref: ItemRef): AsyncGenerator<string> {
    safeId(ref.drive_id);
    safeId(ref.item_id);
    let next: string | undefined;
    const tokens = new Set<string>();
    for (let page = 0; page < this.maxFolderPages; page++) {
      const result = pageSchema.parse(
        await this.client.call("search_files", {
          query: `parentId = '${ref.item_id}' and trashed = false`,
          pageSize: 16,
          excludeContentSnippets: true,
          ...(next ? { pageToken: next } : {}),
        }),
      );
      for (const file of result.files ?? []) yield file.id;
      next = result.nextPageToken;
      if (next === undefined) return;
      if (tokens.has(next)) throw new ProviderError();
      tokens.add(next);
    }
    throw new ProviderLimitError("page_limit");
  }

  async content(
    ref: ItemRef,
    limit: number,
    beforeDownload: () => Promise<void>,
  ): Promise<Uint8Array<ArrayBuffer>> {
    safeId(ref.drive_id);
    safeId(ref.item_id);
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 256 * 1024)
      throw new ProviderError();
    await beforeDownload();
    const result = contentSchema.parse(
      await this.client.call("download_file_content", { fileId: ref.item_id }),
    );
    if (
      result.id !== ref.item_id ||
      !textMime(result.mimeType) ||
      result.content.length > 4 * Math.ceil(limit / 3)
    )
      throw new ProviderError(true);
    const bytes = Buffer.from(result.content, "base64");
    if (
      bytes.byteLength !== limit ||
      bytes.toString("base64") !== result.content
    )
      throw new ProviderError(true);
    return Uint8Array.from(bytes);
  }
}
