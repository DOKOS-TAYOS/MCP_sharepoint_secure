import {
  GraphError,
  type GraphReader,
  type ItemRef,
  type Snapshot,
} from "./graph.js";
import {
  assignedRoles,
  authorize,
  type Identity,
  type Operation,
  type Policy,
  type Target,
} from "./policy.js";

type ReadOperation = Exclude<Operation, "append_csv">;
type Discovery = "list" | "search";
type DiscoveryItem = Pick<Target, "drive_id" | "item_id" | "kind" | "name">;
type Metadata = DiscoveryItem & Pick<Target, "size_bytes">;
const MAX_RETURNED = 20;
const MAX_CANDIDATES = 64;
const MAX_READ_BYTES = 256 * 1024;

function entry(target: Target): DiscoveryItem {
  const { drive_id, item_id, kind, name } = target;
  return { drive_id, item_id, kind, name };
}

export class SharePointReader {
  constructor(
    private readonly policy: Policy,
    private readonly identity: Identity,
    private readonly graph: GraphReader,
  ) {}

  private permitsDrive(ref: ItemRef, operation: ReadOperation): boolean {
    const roles = assignedRoles(this.policy, this.identity) ?? [];
    return roles.some((role) =>
      this.policy.roles[role]?.some(
        (rule) =>
          rule.operations.includes(operation) &&
          this.policy.resources[rule.resource]?.drive_id === ref.drive_id,
      ),
    );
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
    if (!this.permitsDrive(ref, operation)) throw new GraphError(true);
    const result = await this.graph.resolve(ref);
    if (!this.decision(result, operation).allowed) throw new GraphError(true);
    return result;
  }

  private async stable(
    ref: ItemRef,
    operation: ReadOperation,
    before: Snapshot,
  ): Promise<boolean> {
    const after = await this.resolve(ref, operation);
    return before.stamp === after.stamp;
  }

  async getMetadata(ref: ItemRef): Promise<Metadata> {
    const item = await this.resolve(ref, "get_metadata");
    if (!(await this.stable(ref, "get_metadata", item)))
      throw new GraphError(true);
    const { size_bytes } = item.target;
    return {
      ...entry(item.target),
      ...(size_bytes === undefined ? {} : { size_bytes }),
    };
  }

  async read(ref: ItemRef): Promise<string> {
    const item = await this.resolve(ref, "read");
    const decision = this.decision(item, "read");
    const size = item.target.size_bytes;
    if (
      !decision.allowed ||
      !item.version ||
      !/\.(txt|csv)$/i.test(item.target.name) ||
      size === undefined ||
      size > Math.min(decision.constraints.max_file_bytes ?? 0, MAX_READ_BYTES)
    ) {
      throw new GraphError(true);
    }
    const bytes = await this.graph.content(ref, size);
    if (bytes.byteLength !== size || !(await this.stable(ref, "read", item)))
      throw new GraphError(true);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject binary controls while keeping newline, CR and tab.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))
      throw new GraphError(true);
    return text;
  }

  async discover(
    ref: ItemRef,
    operation: Discovery,
    query?: string,
  ): Promise<DiscoveryItem[]> {
    const root = await this.resolve(ref, operation);
    if (root.target.kind !== "folder") throw new GraphError(true);
    const needle = query?.toLowerCase();
    const folders = [ref.item_id];
    const visited = new Set(folders);
    const matches: Snapshot[] = [];
    let remaining = MAX_CANDIDATES;
    scan: for (const folder of folders) {
      // Recheck queued folders before fetching their children.
      if (folder !== ref.item_id) {
        const current = await this.graph
          .resolve({ ...ref, item_id: folder })
          .catch(skipUnavailable);
        if (
          current?.target.kind !== "folder" ||
          !current.target.ancestors.includes(ref.item_id) ||
          !this.decision(current, operation).allowed
        )
          continue;
      }
      for await (const item_id of this.graph.children({
        ...ref,
        item_id: folder,
      })) {
        if (--remaining < 0) break scan;
        if (visited.has(item_id)) continue;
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
        if (
          operation === "list" ||
          (candidate.target.kind === "file" &&
            needle !== undefined &&
            candidate.target.name.toLowerCase().includes(needle))
        )
          matches.push(candidate);
        if (matches.length >= MAX_RETURNED) break scan;
      }
    }
    const results: DiscoveryItem[] = [];
    for (const candidate of matches) {
      if (
        await this.stable(candidate.target, operation, candidate).catch(
          skipUnavailable,
        )
      ) {
        results.push(entry(candidate.target));
      }
    }
    if (!(await this.stable(ref, operation, root))) throw new GraphError(true);
    return results;
  }
}

function skipUnavailable(error: unknown): undefined {
  if (error instanceof GraphError && error.unavailable) return undefined;
  throw error;
}
