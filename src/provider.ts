import type { Target } from "./policy.js";

export interface ItemRef {
  readonly drive_id: string;
  readonly item_id: string;
}

export interface Snapshot {
  readonly target: Target;
  readonly version: string | null;
  readonly url: string;
  readonly stamp: string;
}

export type BudgetLimit = "graph_budget" | "provider_budget";

export class ProviderError extends Error {
  constructor(readonly unavailable = false) {
    super("Storage provider request rejected.");
  }
}

export class ProviderLimitError extends Error {
  constructor(readonly limit: BudgetLimit | "page_limit") {
    super("Storage provider scan limit reached.");
  }
}

/** Per-operation adapter. Never accept identity or ancestry from an MCP caller. */
export interface DocumentReader {
  readonly requestsLeft: number;
  readonly maxResolveRequests: number;
  readonly maxFolderPages: number;
  readonly budgetLimit: BudgetLimit;
  resolveCost(depth: number): number;
  resolve(ref: ItemRef, maxAncestors?: number): Promise<Snapshot>;
  children(ref: ItemRef): AsyncGenerator<string>;
  content(
    ref: ItemRef,
    limit: number,
    beforeDownload: () => Promise<void>,
  ): Promise<Uint8Array<ArrayBuffer>>;
}
