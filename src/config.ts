import { MAX_FILE_BYTES, MAX_ROWS_PER_CALL, isAlias, isExtension, isGraphId, isGoogleId, isGoogleSubject, isGuid, isKind, isOperation } from "./policy.js";
import type { Constraints, Policy, Provider, Resource, Rule } from "./policy.js";
import { isFilterName, isMimeType, MAX_FILTER_VALUES } from "./restrictions.js";
import type { NameSelection, Restrictions, Selection } from "./restrictions.js";

import { isPluginName } from "./plugin-catalog.js";

type Obj = Record<string, unknown>;

export class PolicyConfigError extends Error {}

function fail(path: string, message: string): never {
  throw new PolicyConfigError(`${path}: ${message}`);
}
function object(value: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Obj {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fail(path, "expected object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return fail(path, "expected plain object");
  const result = value as Obj;
  for (const key of Object.keys(result)) if (![...required, ...optional].includes(key)) fail(path, "unknown field");
  for (const key of required) if (!Object.hasOwn(result, key)) fail(`${path}.${key}`, "required field");
  return result;
}
function dictionary<T>(value: unknown, path: string, validKey: (key: unknown) => key is string, parse: (value: unknown, path: string) => T): Readonly<Record<string, T>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fail(path, "expected mapping");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return fail(path, "expected plain mapping");
  const result: Record<string, T> = Object.create(null) as Record<string, T>;
  for (const [key, entry] of Object.entries(value)) {
    if (!validKey(key)) fail(path, "invalid mapping key");
    result[key] = parse(entry, `${path}.${key}`);
  }
  return Object.freeze(result);
}
function list<T>(value: unknown, path: string, valid: (item: unknown) => item is T): readonly T[] {
  if (!Array.isArray(value) || value.length === 0 || !Array.from(value).every(valid)) return fail(path, "expected nonempty list of valid values");
  if (new Set(value).size !== value.length) fail(path, "duplicate values");
  return Object.freeze([...value] as T[]);
}
function integer(value: unknown, path: string, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > maximum) return fail(path, `expected integer between 1 and ${maximum}`);
  return value;
}
function column(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(value);
}
function resource(value: unknown, path: string, validId: (value: unknown) => value is string): Resource {
  const x = object(value, path, ["drive_id", "item_id", "kind"], ["recursive"]);
  if (!validId(x.drive_id) || !validId(x.item_id)) return fail(path, "invalid provider identifier");
  if (!isKind(x.kind)) return fail(`${path}.kind`, "expected file or folder");
  if (x.recursive !== undefined && typeof x.recursive !== "boolean") return fail(`${path}.recursive`, "expected boolean");
  if (x.kind === "file" && x.recursive === true) return fail(path, "file cannot be recursive");
  return Object.freeze({ drive_id: x.drive_id, item_id: x.item_id, kind: x.kind, recursive: x.recursive === true });
}
function constraints(value: unknown, path: string): Constraints {
  if (value === undefined) return Object.freeze({});
  const x = object(value, path, [], ["max_file_bytes", "max_rows_per_call", "columns"]);
  return Object.freeze({
    ...(x.max_file_bytes !== undefined ? { max_file_bytes: integer(x.max_file_bytes, `${path}.max_file_bytes`, MAX_FILE_BYTES) } : {}),
    ...(x.max_rows_per_call !== undefined ? { max_rows_per_call: integer(x.max_rows_per_call, `${path}.max_rows_per_call`, MAX_ROWS_PER_CALL) } : {}),
    ...(x.columns !== undefined ? { columns: list(x.columns, `${path}.columns`, column) } : {}),
  });
}
function rule(value: unknown, path: string, resources: Policy["resources"]): Rule {
  const x = object(value, path, ["resource", "operations"], ["extensions", "constraints"]);
  if (!isAlias(x.resource)) return fail(`${path}.resource`, "invalid resource alias");
  const target = resources[x.resource];
  if (!target) return fail(`${path}.resource`, "unknown resource alias");
  const operations = list(x.operations, `${path}.operations`, isOperation);
  const extensions = x.extensions === undefined ? undefined : list(x.extensions, `${path}.extensions`, isExtension);
  const limits = constraints(x.constraints, `${path}.constraints`);
  const read = operations.includes("read");
  const append = operations.includes("append_csv") || operations.includes("preview_append_csv");
  const validate = operations.includes("validate_csv");
  const plugin = operations.some(isPluginName);
  if ((read || append || plugin) && (!extensions || limits.max_file_bytes === undefined)) fail(path, "content operations require extensions and max_file_bytes");
  if (!read && !append && !plugin && limits.max_file_bytes !== undefined) fail(path, "max_file_bytes requires a content operation");
  if (append && (target.kind !== "file" || extensions?.length !== 1 || extensions[0] !== "csv" || !limits.columns || limits.max_rows_per_call === undefined)) {
    fail(path, "append_csv requires an exact file, csv extension, columns and max_rows_per_call");
  }
  if (validate && (!extensions || extensions.length !== 1 || extensions[0] !== "csv" || !limits.columns)) fail(path, "validate_csv requires csv extension and columns");
  if (operations.includes("text_statistics") && extensions?.some(ext => ext !== "txt" && ext !== "csv")) fail(path, "text_statistics supports only txt and csv");
  if (!append && limits.max_rows_per_call !== undefined) fail(path, "row limit requires append or preview");
  if (!append && !validate && limits.columns !== undefined) fail(path, "columns require a CSV operation");
  return Object.freeze({ resource: x.resource, operations, ...(extensions ? { extensions } : {}), constraints: limits });
}

function filterList(value: unknown, path: string, valid: (item: unknown) => item is string): readonly string[] {
  const values = list(value, path, valid);
  if (values.length > MAX_FILTER_VALUES) fail(path, "too many filter values");
  return values;
}
function selection(value: unknown, path: string, valid: (item: unknown) => item is string): Selection {
  const x = object(value, path, [], ["allow", "deny"]);
  if (Object.keys(x).length === 0) fail(path, "empty selection");
  return Object.freeze({
    ...(Object.hasOwn(x, "allow") ? { allow: filterList(x.allow, `${path}.allow`, valid) } : {}),
    ...(Object.hasOwn(x, "deny") ? { deny: filterList(x.deny, `${path}.deny`, valid) } : {}),
  });
}
function nameSelection(value: unknown, path: string): NameSelection {
  const x = object(value, path, [], ["allow", "deny", "allow_glob", "deny_glob"]);
  if (Object.keys(x).length === 0) fail(path, "empty name selection");
  const allowGlob = Object.hasOwn(x, "allow_glob") ? filterList(x.allow_glob, `${path}.allow_glob`, isFilterName) : undefined;
  const denyGlob = Object.hasOwn(x, "deny_glob") ? filterList(x.deny_glob, `${path}.deny_glob`, isFilterName) : undefined;
  if ([...(allowGlob ?? []), ...(denyGlob ?? [])].reduce((total, pattern) => total + pattern.normalize("NFKC").toLowerCase().length, 0) > 2048) fail(path, "glob character budget exceeded");
  return Object.freeze({
    ...(Object.hasOwn(x, "allow") ? { allow: filterList(x.allow, `${path}.allow`, isFilterName) } : {}),
    ...(Object.hasOwn(x, "deny") ? { deny: filterList(x.deny, `${path}.deny`, isFilterName) } : {}),
    ...(allowGlob ? { allow_glob: allowGlob } : {}),
    ...(denyGlob ? { deny_glob: denyGlob } : {}),
  });
}
function restrictions(value: unknown, resources: Policy["resources"], validId: (value: unknown) => value is string): Restrictions {
  const path = "policy.restrictions";
  const x = object(value, path, [], ["resources", "drives", "names", "extensions", "mime_types", "sharing"]);
  const resourceAlias = (item: unknown): item is string => isAlias(item) && Object.hasOwn(resources, item);
  let sharing: Restrictions["sharing"];
  if (Object.hasOwn(x, "sharing")) {
    const s = object(x.sharing, `${path}.sharing`, ["default"], ["exceptions"]);
    if (s.default !== "allow" && s.default !== "deny") fail(`${path}.sharing.default`, "expected allow or deny");
    sharing = Object.freeze({
      default: s.default,
      ...(Object.hasOwn(s, "exceptions") ? { exceptions: filterList(s.exceptions, `${path}.sharing.exceptions`, resourceAlias) } : {}),
    });
  }
  return Object.freeze({
    ...(Object.hasOwn(x, "resources") ? { resources: selection(x.resources, `${path}.resources`, resourceAlias) } : {}),
    ...(Object.hasOwn(x, "drives") ? { drives: selection(x.drives, `${path}.drives`, validId) } : {}),
    ...(Object.hasOwn(x, "names") ? { names: nameSelection(x.names, `${path}.names`) } : {}),
    ...(Object.hasOwn(x, "extensions") ? { extensions: selection(x.extensions, `${path}.extensions`, isExtension) } : {}),
    ...(Object.hasOwn(x, "mime_types") ? { mime_types: selection(x.mime_types, `${path}.mime_types`, isMimeType) } : {}),
    ...(sharing ? { sharing } : {}),
  });
}

/** Strict, dependency-free validation of parsed configuration data; never pass raw YAML here. */
export function parsePolicy(value: unknown): Policy {
  const v = object(value, "policy", ["version", "default", "resources", "roles", "assignments"], ["tenant_id", "account_id", "provider", "restrictions", "plugins"]);
  if (v.default !== "deny") return fail("policy.default", "expected deny");
  let provider: Provider;
  let tenant: string;
  if (v.version === 1 && !Object.hasOwn(v, "provider") && !Object.hasOwn(v, "account_id") && isGuid(v.tenant_id)) {
    provider = "microsoft";
    tenant = v.tenant_id;
  } else if (v.version === 2 && v.provider === "google_drive" && !Object.hasOwn(v, "tenant_id") && isGoogleSubject(v.account_id)) {
    provider = "google_drive";
    tenant = v.account_id;
  } else {
    return fail("policy", "expected a version 1 Microsoft tenant or version 2 Google account policy");
  }
  const x = v;
  const plugins = Object.hasOwn(x, "plugins") ? list(x.plugins, "policy.plugins", isPluginName) : undefined;
  const validId = provider === "google_drive" ? (id: unknown): id is string => isGoogleId(id) && id !== "root" : isGraphId;
  const resources = dictionary(x.resources, "policy.resources", isAlias, (entry, path) => resource(entry, path, validId));
  const roles = dictionary(x.roles, "policy.roles", isAlias, (entry, path): readonly Rule[] => {
    const r = object(entry, path, ["allow"]);
    if (!Array.isArray(r.allow) || r.allow.length === 0 || Array.from(r.allow).some(item => item === undefined)) return fail(`${path}.allow`, "expected nonempty rule list");
    return Object.freeze(r.allow.map((item, index): Rule => rule(item, `${path}.allow[${index}]`, resources)));
  });
  const a = object(x.assignments, "policy.assignments", ["users", "groups"]);
  const parseRoles = (entry: unknown, path: string): readonly string[] => {
    const names = list(entry, path, isAlias);
    for (const name of names) if (!roles[name]) fail(path, "unknown role alias");
    return names;
  };
  const validUser = provider === "google_drive" ? (id: unknown): id is string => isGoogleSubject(id) && id === tenant : isGuid;
  const users = dictionary(a.users, "policy.assignments.users", validUser, parseRoles);
  const groups = dictionary(a.groups, "policy.assignments.groups", isGuid, parseRoles);
  if (provider === "google_drive" && Object.keys(groups).length) fail("policy.assignments.groups", "Google group membership is not verified");
  return Object.freeze({
    version: provider === "google_drive" ? 2 : 1, default: "deny", tenant_id: tenant, resources, roles,
    ...(provider === "google_drive" ? { provider } : {}),
    ...(Object.hasOwn(x, "restrictions") ? { restrictions: restrictions(x.restrictions, resources, validId) } : {}),
    ...(plugins ? { plugins } : {}),
    assignments: Object.freeze({ users, groups }),
  });
}
