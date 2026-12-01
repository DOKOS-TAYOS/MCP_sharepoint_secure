import {
  type DocumentReader,
  type ItemRef,
  ProviderError as GraphError,
  ProviderLimitError as GraphLimitError,
  type Snapshot,
} from "./provider.js";
import { type PluginName } from "./plugin-catalog.js";
import { pluginDescriptor } from "./plugins.js";
import {
  assignedRoles,
  authorize,
  type Identity,
  type Operation,
  type Policy,
  type Resource,
  type Target,
} from "./policy.js";

export type ReadOperation = Exclude<Operation, "append_csv" | PluginName>;
type Discovery = "list" | "search";
type DiscoveryItem = Pick<Target, "drive_id" | "item_id" | "kind" | "name">;
type Metadata = DiscoveryItem & Pick<Target, "size_bytes">;
type ScanLimit =
  | GraphLimitError["limit"]
  | "candidate_limit"
  | "result_limit"
  | "source_changed";
interface ScanStatus {
  readonly complete: boolean;
  readonly limits: readonly ScanLimit[];
}
interface Root extends DiscoveryItem {
  readonly alias: string;
  readonly operations: readonly ReadOperation[];
}
interface Document {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}
const MAX_RETURNED = 20;
const MAX_CANDIDATES = 64;
const MAX_READ_BYTES = 256 * 1024;
const READ_OPERATIONS = ["list", "search", "get_metadata", "read"] as const;

function entry(target: Target): DiscoveryItem {
  const { drive_id, item_id, kind, name } = target;
  return { drive_id, item_id, kind, name };
}

function document(item: Snapshot): Document {
  return {
    id: `${item.target.drive_id}.${item.target.item_id}`,
    title: item.target.name,
    url: item.url,
  };
}

function status(limits: ReadonlySet<ScanLimit>): ScanStatus {
  return { complete: limits.size === 0, limits: [...limits] };
}

function skipUnavailable(error: unknown): undefined {
  if (error instanceof GraphError && error.unavailable) return undefined;
  throw error;
}

export class DocumentService {
  private readonly grants: ReadonlyMap<string, ReadonlySet<ReadOperation>>;

  constructor(
    private readonly policy: Policy,
    private readonly identity: Identity,
    private readonly graph: DocumentReader,
  ) {
    const grants = new Map<string, Set<ReadOperation>>();
    for (const role of assignedRoles(policy, identity) ?? []) {
      for (const rule of policy.roles[role] ?? []) {
        const operations =
          grants.get(rule.resource) ?? new Set<ReadOperation>();
        for (const operation of READ_OPERATIONS) {
          if (rule.operations.includes(operation)) operations.add(operation);
        }
        if (operations.size > 0) grants.set(rule.resource, operations);
      }
    }
    this.grants = grants;
  }

  private resolveRoot(resource: Resource): Promise<Snapshot | undefined> {
    return this.graph.resolve(resource).catch(skipUnavailable);
  }

  private decision(
    snapshot: Snapshot,
    operation: ReadOperation,
  ): ReturnType<typeof authorize> {
    return authorize(this.policy, {
      identity: this.identity,
      operation,
      target: snapshot.target,
    });
  }

  private async resolve(
    ref: ItemRef,
    operation: ReadOperation,
  ): Promise<Snapshot> {
    const permitted = [...this.grants].some(
      ([alias, operations]) =>
        operations.has(operation) &&
        this.policy.resources[alias]?.drive_id === ref.drive_id,
    );
    if (!permitted) throw new GraphError(true);
    const result = await this.graph.resolve(ref);
    if (!this.decision(result, operation).allowed) throw new GraphError(true);
    return result;
  }

  private async unchanged(before: Snapshot): Promise<boolean> {
    return (
      before.stamp ===
      (await this.graph.resolve(before.target, before.target.ancestors.length))
        .stamp
    );
  }

  private readable(item: Snapshot): boolean {
    const decision = this.decision(item, "read");
    const size = item.target.size_bytes;
    return (
      decision.allowed &&
      Boolean(item.version) &&
      /\.(txt|csv)$/i.test(item.target.name) &&
      size !== undefined &&
      size <= Math.min(decision.constraints.max_file_bytes ?? 0, MAX_READ_BYTES)
    );
  }

  async getMetadata(ref: ItemRef): Promise<Metadata> {
    const item = await this.resolve(ref, "get_metadata");
    if (!(await this.unchanged(item))) throw new GraphError(true);
    const { size_bytes } = item.target;
    return {
      ...entry(item.target),
      ...(size_bytes === undefined ? {} : { size_bytes }),
    };
  }

  private async readSnapshot(
    item: Snapshot,
  ): Promise<{ bytes: Uint8Array; text: string }> {
    const size = item.target.size_bytes;
    if (size === undefined || !this.readable(item)) throw new GraphError(true);

    const check = async (): Promise<void> => {
      if (!(await this.unchanged(item))) throw new GraphError(true);
    };
    const bytes = await this.graph.content(item.target, size, check);
    if (bytes.byteLength !== size) throw new GraphError(true);
    await check();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject binary controls while keeping newline, CR and tab.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))
      throw new GraphError(true);
    return { bytes, text };
  }

  async fetch(ref: ItemRef): Promise<Document & { text: string }> {
    const item = await this.resolve(ref, "read");
    const { text } = await this.readSnapshot(item);
    return { ...document(item), text };
  }

  async executePlugin(
    ref: ItemRef,
    name: PluginName,
    input: unknown,
  ): Promise<Readonly<Record<string, number | boolean>>> {
    if (!this.policy.plugins?.includes(name)) throw new GraphError(true);
    const plugin = pluginDescriptor(name);
    const parameters = plugin.parameters.parse(input);
    const item = await this.resolve(ref, "read");
    const decision = authorize(this.policy, {
      identity: this.identity,
      target: item.target,
      operation: name,
      ...(parameters.rows ? { row_count: parameters.rows.length } : {}),
    });
    if (!decision.allowed || !decision.constraints.max_file_bytes)
      throw new GraphError(true);
    const { bytes, text } = await this.readSnapshot(item);
    return plugin.execute(bytes, text, parameters, {
      ...decision.constraints,
      max_file_bytes: Math.min(
        decision.constraints.max_file_bytes,
        MAX_READ_BYTES,
      ),
    });
  }

  async roots(): Promise<ScanStatus & { roots: Root[] }> {
    const roots: Root[] = [];
    const limits = new Set<ScanLimit>();
    let candidates = 0;
    for (const alias of [...this.grants.keys()].sort()) {
      if (roots.length >= MAX_RETURNED || candidates++ >= MAX_CANDIDATES) {
        limits.add(
          roots.length >= MAX_RETURNED ? "result_limit" : "candidate_limit",
        );
        break;
      }
      // Reserve enough to verify a complete root twice.
      if (this.graph.requestsLeft < 2 * this.graph.maxResolveRequests) {
        limits.add(this.graph.budgetLimit);
        break;
      }
      const resource = this.policy.resources[alias];
      if (!resource) continue;
      const item = await this.resolveRoot(resource);
      if (!item || item.target.kind !== resource.kind) continue;
      const operations = READ_OPERATIONS.filter(
        (operation) =>
          this.grants.get(alias)?.has(operation) &&
          (operation !== "list" || item.target.kind === "folder") &&
          (operation !== "read" || this.readable(item)) &&
          this.decision(item, operation).allowed,
      );
      if (operations.length === 0) continue;
      if (!(await this.unchanged(item).catch(skipUnavailable))) {
        limits.add("source_changed");
        continue;
      }
      roots.push({ ...entry(item.target), alias, operations });
    }
    return { roots, ...status(limits) };
  }

  async search(query: string): Promise<ScanStatus & { results: Document[] }> {
    const matches = new Map<string, Document>();
    const limits = new Set<ScanLimit>();
    const needle = query.toLowerCase();
    const isMatch = (item: Snapshot): boolean =>
      item.target.kind === "file" &&
      item.target.name.toLowerCase().includes(needle) &&
      this.readable(item);
    const scan = { remaining: MAX_CANDIDATES, limits };
    // Different aliases can refer to the same configured root.
    const visited = new Set<string>();
    for (const alias of [...this.grants.keys()].sort()) {
      if (!this.grants.get(alias)?.has("search")) continue;
      const resource = this.policy.resources[alias];
      if (!resource) continue;
      const key = `${resource.drive_id}.${resource.item_id}:${resource.kind}`;
      if (visited.has(key)) continue;
      visited.add(key);
      if (matches.size >= MAX_RETURNED || scan.remaining-- <= 0) {
        limits.add(
          matches.size >= MAX_RETURNED ? "result_limit" : "candidate_limit",
        );
        break;
      }
      if (this.graph.requestsLeft < 2 * this.graph.maxResolveRequests) {
        limits.add(this.graph.budgetLimit);
        break;
      }
      const item = await this.resolveRoot(resource);
      if (
        !item ||
        item.target.kind !== resource.kind ||
        !this.decision(item, "search").allowed
      )
        continue;
      if (item.target.kind === "file") {
        if (!isMatch(item)) continue;
        if (await this.unchanged(item).catch(skipUnavailable)) {
          const result = document(item);
          matches.set(result.id, result);
        } else {
          limits.add("source_changed");
        }
        continue;
      }
      const items = await this.scan(
        item,
        "search",
        (candidate): boolean =>
          isMatch(candidate) && !matches.has(document(candidate).id),
        scan,
        MAX_RETURNED - matches.size,
      ).catch((error: unknown): undefined => {
        skipUnavailable(error);
        limits.add("source_changed");
        return undefined;
      });
      for (const candidate of items ?? []) {
        const result = document(candidate);
        matches.set(result.id, result);
      }
      if (
        limits.has(this.graph.budgetLimit) ||
        limits.has("candidate_limit") ||
        limits.has("result_limit")
      )
        break;
    }
    return { results: [...matches.values()], ...status(limits) };
  }

  async discover(
    ref: ItemRef,
    operation: Discovery,
    query?: string,
  ): Promise<ScanStatus & { items: DiscoveryItem[] }> {
    const root = await this.resolve(ref, operation);
    if (root.target.kind !== "folder") throw new GraphError(true);
    const limits = new Set<ScanLimit>();
    const needle = query?.toLowerCase();
    const items = await this.scan(
      root,
      operation,
      (item): boolean =>
        operation === "list" ||
        (item.target.kind === "file" &&
          needle !== undefined &&
          item.target.name.toLowerCase().includes(needle)),
      { remaining: MAX_CANDIDATES, limits },
      MAX_RETURNED,
    );
    return {
      items: items.map((item) => entry(item.target)),
      ...status(limits),
    };
  }

  private async scan(
    root: Snapshot,
    operation: Discovery,
    match: (item: Snapshot) => boolean,
    scan: { remaining: number; limits: Set<ScanLimit> },
    resultLimit: number,
  ): Promise<Snapshot[]> {
    const ref = root.target;
    const folders = [ref.item_id];
    const visited = new Set(folders);
    const matches: Snapshot[] = [];
    // Reserve requests to recheck the root and every match before returning.
    let reserve = this.graph.resolveCost(root.target.ancestors.length);
    scanFolders: for (const folder of folders) {
      if (
        this.graph.requestsLeft <
        reserve + this.graph.maxResolveRequests + this.graph.maxFolderPages
      ) {
        scan.limits.add(this.graph.budgetLimit);
        break;
      }
      // Recheck queued folders before fetching their children.
      if (folder !== ref.item_id) {
        const current = await this.graph
          .resolve({ ...ref, item_id: folder })
          .catch(skipUnavailable);
        if (
          current?.target.kind !== "folder" ||
          !current.target.ancestors.includes(ref.item_id) ||
          !this.decision(current, operation).allowed
        ) {
          scan.limits.add("source_changed");
          continue;
        }
      }
      try {
        for await (const item_id of this.graph.children({
          ...ref,
          item_id: folder,
        })) {
          if (scan.remaining-- <= 0) {
            scan.limits.add("candidate_limit");
            break scanFolders;
          }
          if (visited.has(item_id)) continue;
          if (
            this.graph.requestsLeft <
            reserve +
              2 * this.graph.maxResolveRequests +
              this.graph.maxFolderPages
          ) {
            scan.limits.add(this.graph.budgetLimit);
            break scanFolders;
          }
          const candidate = await this.graph
            .resolve({ ...ref, item_id })
            .catch(skipUnavailable);
          if (
            !candidate ||
            candidate.target.ancestors[0] !== folder ||
            !candidate.target.ancestors.includes(ref.item_id) ||
            !this.decision(candidate, operation).allowed
          )
            continue;
          visited.add(item_id);
          if (operation === "search" && candidate.target.kind === "folder")
            folders.push(item_id);
          if (match(candidate)) {
            matches.push(candidate);
            reserve += this.graph.resolveCost(
              candidate.target.ancestors.length,
            );
          }
          if (matches.length >= resultLimit) {
            scan.limits.add("result_limit");
            break scanFolders;
          }
        }
      } catch (error) {
        if (error instanceof GraphLimitError && error.limit === "page_limit") {
          scan.limits.add(error.limit);
        } else {
          skipUnavailable(error);
          scan.limits.add("source_changed");
        }
      }
    }

    const results: Snapshot[] = [];
    for (const candidate of matches) {
      if (await this.unchanged(candidate).catch(skipUnavailable))
        results.push(candidate);
      else scan.limits.add("source_changed");
    }
    if (!(await this.unchanged(root))) throw new GraphError(true);
    return results;
  }
}

export { DocumentService as SharePointReader };
