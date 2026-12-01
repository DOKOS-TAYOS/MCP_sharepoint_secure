import { isPluginName, PLUGIN_NAMES, type PluginName } from "./plugin-catalog.js";
import { restrictionReason } from "./restrictions.js";
import type { RestrictionFacts, RestrictionReason, Restrictions } from "./restrictions.js";

/** Offline authorization core. Only server-verified facts may reach this API in production. */
export const OPERATIONS = Object.freeze(["list", "search", "get_metadata", "read", "append_csv", ...PLUGIN_NAMES] as const);
export type Operation = (typeof OPERATIONS)[number];
export type Kind = "file" | "folder";
export type Provider = "microsoft" | "google_drive";

export interface Resource {
  readonly drive_id: string;
  readonly item_id: string;
  readonly kind: Kind;
  readonly recursive: boolean;
}
export interface Constraints {
  readonly max_file_bytes?: number;
  readonly max_rows_per_call?: number;
  readonly columns?: readonly string[];
}
export interface Rule {
  readonly resource: string;
  readonly operations: readonly Operation[];
  readonly extensions?: readonly string[];
  readonly constraints: Constraints;
}
export interface Policy {
  readonly version: 1 | 2;
  readonly provider?: Provider;
  readonly default: "deny";
  readonly tenant_id: string;
  readonly restrictions?: Restrictions;
  readonly plugins?: readonly PluginName[];
  readonly resources: Readonly<Record<string, Resource>>;
  readonly roles: Readonly<Record<string, readonly Rule[]>>;
  readonly assignments: {
    readonly users: Readonly<Record<string, readonly string[]>>;
    readonly groups: Readonly<Record<string, readonly string[]>>;
  };
}
export interface Identity {
  readonly provider?: Provider;
  readonly tenant_id: string;
  readonly user_id: string;
  /** Null means membership was not resolved; only direct user grants are considered. */
  readonly group_ids: readonly string[] | null;
}
export interface Target extends RestrictionFacts {
  readonly provider?: Provider;
  readonly drive_id: string;
  readonly item_id: string;
  readonly kind: Kind;
  readonly name: string;
  /** Current, verified ancestor item IDs in the same drive, never supplied by an MCP caller. */
  readonly ancestors: readonly string[];
  readonly external: boolean;
  readonly size_bytes?: number;
}
export interface Request {
  readonly identity: Identity;
  readonly target: Target;
  readonly operation: Operation;
  /** Actual validated row count, not a caller-declared count. */
  readonly row_count?: number;
}
export type Decision =
  | { readonly allowed: false; readonly reason: "invalid_request" | "invalid_identity" | "invalid_target" | "invalid_operation" | "no_matching_rule" | RestrictionReason }
  | { readonly allowed: true; readonly reason: "matching_rule"; readonly role: string; readonly rule_index: number; readonly constraints: Constraints };

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS_PER_CALL = 1000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ALIAS = /^[a-z][a-z0-9_-]{0,63}$/;
const EXTENSION = /^[a-z0-9]{1,16}$/;
const GRAPH_ID = /^[A-Za-z0-9!_-]{1,512}$/;

export function isGuid(value: unknown): value is string {
  return typeof value === "string" && GUID.test(value);
}
export function isGoogleId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(value);
}
export function isGoogleSubject(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{1,255}$/.test(value);
}
export function isGraphId(value: unknown): value is string {
  return typeof value === "string" && GRAPH_ID.test(value);
}
export function isAlias(value: unknown): value is string {
  return typeof value === "string" && ALIAS.test(value) && !["constructor", "prototype", "__proto__"].includes(value);
}
export function isExtension(value: unknown): value is string {
  return typeof value === "string" && EXTENSION.test(value);
}
export function isOperation(value: unknown): value is Operation {
  return typeof value === "string" && (OPERATIONS as readonly string[]).includes(value);
}
export function isKind(value: unknown): value is Kind {
  return value === "file" || value === "folder";
}
function validSize(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function uniqueStrings(value: unknown, predicate: (item: unknown) => item is string): value is readonly string[] {
  return Array.isArray(value) && Array.from(value).every(predicate) && new Set(value).size === value.length;
}
function validIdentity(identity: Identity, policy: Policy): boolean {
  if (!identity || (identity.provider ?? "microsoft") !== (policy.provider ?? "microsoft") || identity.tenant_id !== policy.tenant_id) return false;
  if (policy.provider === "google_drive") {
    return isGoogleSubject(identity.user_id) && identity.user_id === policy.tenant_id && identity.group_ids === null;
  }
  return isGuid(identity.tenant_id) && isGuid(identity.user_id)
    && (identity.group_ids === null || uniqueStrings(identity.group_ids, isGuid));
}
function validTarget(target: Target, policy: Policy): boolean {
  const validId = policy.provider === "google_drive" ? (id: unknown): id is string => isGoogleId(id) && id !== "root" : isGraphId;
  return !!target && (target.provider ?? "microsoft") === (policy.provider ?? "microsoft") && validId(target.drive_id) && validId(target.item_id) && isKind(target.kind)
    && target.external === false && uniqueStrings(target.ancestors, validId)
    && !target.ancestors.includes(target.item_id) && typeof target.name === "string"
    && target.name.length > 0 && target.name.length <= 255 && !/[\\/\u0000-\u001f\u007f]/u.test(target.name)
    && target.name !== "." && target.name !== ".." && !/[. ]$/u.test(target.name)
    && (target.size_bytes === undefined || validSize(target.size_bytes));
}
function extension(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return undefined;
  const suffix = name.slice(dot + 1).toLowerCase();
  return isExtension(suffix) ? suffix : undefined;
}
function inScope(resource: Resource, target: Target): boolean {
  if (resource.drive_id !== target.drive_id) return false;
  if (resource.item_id === target.item_id) return resource.kind === target.kind;
  return resource.kind === "folder" && resource.recursive && target.ancestors.includes(resource.item_id);
}
function matches(rule: Rule, resource: Resource, request: Request): boolean {
  const { operation, target } = request;
  if (!rule.operations.includes(operation) || !inScope(resource, target)) return false;
  const ext = target.kind === "file" ? extension(target.name) : undefined;
  if (target.kind === "file" && rule.extensions && (ext === undefined || !rule.extensions.includes(ext))) return false;
  if (operation === "read" || operation === "append_csv" || isPluginName(operation)) {
    if (target.kind !== "file" || ext === undefined || !rule.extensions?.includes(ext)
      || !validSize(target.size_bytes) || rule.constraints.max_file_bytes === undefined
      || target.size_bytes > Math.min(rule.constraints.max_file_bytes, MAX_FILE_BYTES)) return false;
  }
  if (operation === "validate_csv" && (ext !== "csv" || !rule.constraints.columns)) return false;
  if (operation === "text_statistics" && ext !== "txt" && ext !== "csv") return false;
  if (operation === "append_csv" || operation === "preview_append_csv") {
    return resource.kind === "file" && resource.item_id === target.item_id && ext === "csv"
      && rule.constraints.columns !== undefined && rule.constraints.max_rows_per_call !== undefined
      && validSize(request.row_count) && request.row_count > 0
      && request.row_count <= Math.min(rule.constraints.max_rows_per_call, MAX_ROWS_PER_CALL);
  }
  return request.row_count === undefined;
}

/** Configured roles only; null indicates an invalid identity. No Graph permission is checked. */
export function assignedRoles(policy: Policy, identity: Identity): readonly string[] | null {
  if (!validIdentity(identity, policy)) return null;
  const roles = new Set(policy.assignments.users[identity.user_id] ?? []);
  for (const id of identity.group_ids ?? []) {
    for (const role of policy.assignments.groups[id] ?? []) roles.add(role);
  }
  return [...roles].sort();
}

/** A complete rule must authorize the operation. Constraints are never combined across rules. */
export function authorize(policy: Policy, request: Request): Decision {
  if (!request || typeof request !== "object" || Array.isArray(request)) return { allowed: false, reason: "invalid_request" };
  const roles = assignedRoles(policy, request.identity);
  if (roles === null) return { allowed: false, reason: "invalid_identity" };
  if (!validTarget(request.target, policy)) return { allowed: false, reason: "invalid_target" };
  if (!isOperation(request.operation)) return { allowed: false, reason: "invalid_operation" };
  if (isPluginName(request.operation) && !policy.plugins?.includes(request.operation)) return { allowed: false, reason: "no_matching_rule" };
  const restricted = restrictionReason(policy.restrictions, request.target, extension(request.target.name), (alias: string): boolean => {
    const resource = policy.resources[alias];
    return resource !== undefined && inScope(resource, request.target);
  });
  if (restricted) return { allowed: false, reason: restricted };
  if (isPluginName(request.operation) && !authorize(policy, { identity: request.identity, target: request.target, operation: "read" }).allowed) return { allowed: false, reason: "no_matching_rule" };
  // Deterministic role order regardless of identity provider ordering.
  for (const role of roles) {
    const rules = policy.roles[role] ?? [];
    for (const [rule_index, rule] of rules.entries()) {
      const resource = policy.resources[rule.resource];
      if (resource && matches(rule, resource, request)) {
        return { allowed: true, reason: "matching_rule", role, rule_index, constraints: rule.constraints };
      }
    }
  }
  return { allowed: false, reason: "no_matching_rule" };
}
