import { parsePolicy } from "./config.js";
import type { Selection } from "./restrictions.js";
import { parseConfigText } from "./yaml.js";

function aliases(prefix: string) {
  const values = new Map<string, string>();
  return (value: string) => {
    let alias = values.get(value);
    if (!alias) {
      alias = prefix + String(values.size + 1).padStart(5, "0");
      values.set(value, alias);
    }
    return alias;
  };
}

function selection(value: Selection, alias: (value: string) => string) {
  return {
    ...(value.allow ? { allow: value.allow.map(alias) } : {}),
    ...(value.deny ? { deny: value.deny.map(alias) } : {}),
  };
}

/** A synthetic structure, not an anonymization or authorization equivalence proof. */
export function syntheticPolicy(document: unknown) {
  const policy = parsePolicy(document);
  const google = policy.version === 2;
  const uuid = aliases("00000000-0000-4000-8000-0000000");
  const account = google ? "100000000000000000001" : uuid(policy.tenant_id);
  const resourceAlias = aliases("resource_");
  const roleAlias = aliases("role_");
  const objectAlias = aliases("id-");
  const objectId = (id: string) =>
    google && id === "my-drive" ? "my-drive" : objectAlias(id);
  const extAlias = aliases("ext");
  const extension = (ext: string) =>
    ["txt", "csv"].includes(ext) ? ext : extAlias(ext);
  const column = aliases("column_");
  const name = aliases("name_");
  const globAlias = aliases("pattern_");
  const glob = (value: string) => `${globAlias(value)}*`;
  const mime = aliases("application/x-fictional-");

  // Sorted aliases retain the relative priority of the original role names.
  const resources = Object.fromEntries(
    Object.keys(policy.resources)
      .sort()
      .map((key) => {
        const resource = policy.resources[key];
        if (!resource) throw new Error("Missing resource.");
        return [
          resourceAlias(key),
          {
            drive_id: objectId(resource.drive_id),
            item_id: objectId(resource.item_id),
            kind: resource.kind,
            recursive: resource.recursive,
          },
        ];
      }),
  );
  const roles = Object.fromEntries(
    Object.keys(policy.roles)
      .sort()
      .map((key) => [
        roleAlias(key),
        {
          allow: (policy.roles[key] ?? []).map((rule) => ({
            resource: resourceAlias(rule.resource),
            operations: rule.operations,
            ...(rule.extensions
              ? { extensions: rule.extensions.map(extension) }
              : {}),
            constraints: {
              ...(rule.constraints.max_file_bytes !== undefined
                ? { max_file_bytes: rule.constraints.max_file_bytes }
                : {}),
              ...(rule.constraints.max_rows_per_call !== undefined
                ? { max_rows_per_call: rule.constraints.max_rows_per_call }
                : {}),
              ...(rule.constraints.columns
                ? { columns: rule.constraints.columns.map(column) }
                : {}),
            },
          })),
        },
      ]),
  );
  const assignment = (
    entries: PolicyAssignments,
    id: (value: string) => string,
  ) =>
    Object.fromEntries(
      Object.keys(entries)
        .sort()
        .map((key) => [id(key), (entries[key] ?? []).map(roleAlias)]),
    );
  const assignments = {
    users: assignment(policy.assignments.users, google ? () => account : uuid),
    groups: assignment(policy.assignments.groups, uuid),
  };
  const r = policy.restrictions;
  const restrictions = r
    ? {
        ...(r.resources
          ? { resources: selection(r.resources, resourceAlias) }
          : {}),
        ...(r.drives ? { drives: selection(r.drives, objectId) } : {}),
        ...(r.extensions
          ? { extensions: selection(r.extensions, extension) }
          : {}),
        ...(r.mime_types ? { mime_types: selection(r.mime_types, mime) } : {}),
        ...(r.names
          ? {
              names: {
                ...selection(r.names, name),
                ...(r.names.allow_glob
                  ? { allow_glob: r.names.allow_glob.map(glob) }
                  : {}),
                ...(r.names.deny_glob
                  ? { deny_glob: r.names.deny_glob.map(glob) }
                  : {}),
              },
            }
          : {}),
        ...(r.sharing
          ? {
              sharing: {
                default: r.sharing.default,
                ...(r.sharing.exceptions
                  ? { exceptions: r.sharing.exceptions.map(resourceAlias) }
                  : {}),
              },
            }
          : {}),
      }
    : undefined;
  const result = {
    ...(google
      ? { version: 2, provider: "google_drive", account_id: account }
      : { version: 1, tenant_id: account }),
    default: "deny",
    resources,
    roles,
    assignments,
    ...(restrictions !== undefined ? { restrictions } : {}),
    ...(policy.plugins ? { plugins: policy.plugins } : {}),
  };
  const text = JSON.stringify(result, null, 2);
  parsePolicy(parseConfigText(text));
  return result;
}

type PolicyAssignments = Readonly<Record<string, readonly string[]>>;
