import { addEntry } from "./editor.mjs";

// A CSV is an explicit addition to a validated file representation.
// Existing entries cannot be replaced or extended, even with identical rows.
export const fields = {
  resources: {
    required: ["alias", "drive_id", "item_id", "kind"],
    optional: ["recursive"],
  },
  roles: {
    required: ["alias", "resource", "operations"],
    optional: [
      "extensions",
      "max_file_bytes",
      "max_rows_per_call",
      "columns",
    ],
  },
  users: { required: ["id", "roles"], optional: [] },
  groups: { required: ["id", "roles"], optional: [] },
};

function split(value) {
  return value.split("|").map((part) => part.trim());
}

function append(mapping, key, value) {
  if (!addEntry(mapping, key, value)) {
    throw new Error("Duplicate, existing or reserved identifier.");
  }
}

export function proposeCsv(base, kind, rows, mapping) {
  if (!Object.hasOwn(fields, kind)) throw new Error("Unknown import type.");
  const schema = fields[kind];
  const selected = [...schema.required, ...schema.optional].filter(
    (key) => mapping[key] !== undefined,
  );
  if (schema.required.some((key) => mapping[key] === undefined)) {
    throw new Error("Map every required field.");
  }
  if (new Set(selected.map((key) => mapping[key])).size !== selected.length) {
    throw new Error("Each mapped column must be distinct.");
  }
  if (kind === "groups" && base.version === 2) {
    throw new Error("Google Drive groups are not supported.");
  }

  const candidate = structuredClone(base);
  const target =
    kind === "resources" || kind === "roles"
      ? candidate[kind]
      : candidate.assignments[kind];
  const additions = Object.create(null);

  for (const [index, row] of rows.entries()) {
    try {
      const value = (key) => {
        if (mapping[key] === undefined) return "";
        const column = mapping[key];
        if (!Number.isInteger(column) || column < 0 || column >= row.length) {
          throw new Error("Invalid column mapping.");
        }
        return row[column].trim();
      };
      for (const key of schema.required) {
        if (!value(key)) throw new Error("Required cell is empty.");
      }
      const key = value(kind === "users" || kind === "groups" ? "id" : "alias");
      if (Object.hasOwn(target, key)) {
        throw new Error("Identifier already exists in the policy.");
      }
      if (kind === "resources") {
        const recursive = value("recursive");
        if (recursive && !["true", "false"].includes(recursive)) {
          throw new Error("Recursive must be true or false.");
        }
        append(additions, key, {
          drive_id: value("drive_id"),
          item_id: value("item_id"),
          kind: value("kind"),
          ...(recursive ? { recursive: recursive === "true" } : {}),
        });
      } else if (kind === "roles") {
        const rule = {
          resource: value("resource"),
          operations: split(value("operations")),
        };
        if (value("extensions")) rule.extensions = split(value("extensions"));
        const constraints = {};
        for (const field of ["max_file_bytes", "max_rows_per_call"]) {
          if (value(field)) {
            if (!/^\d+$/.test(value(field))) {
              throw new Error("Limits must be decimal integers.");
            }
            constraints[field] = Number(value(field));
          }
        }
        if (value("columns")) constraints.columns = split(value("columns"));
        if (Object.keys(constraints).length) rule.constraints = constraints;
        if (!Object.hasOwn(additions, key)) {
          append(additions, key, { allow: [] });
        }
        const rules = additions[key].allow;
        if (
          rules.some((existing) => JSON.stringify(existing) === JSON.stringify(rule))
        ) {
          throw new Error("Duplicate role rule.");
        }
        rules.push(rule);
      } else {
        append(additions, key, split(value("roles")));
      }
    } catch (error) {
      throw new Error(`CSV data row ${index + 1}: ${error.message}`);
    }
  }

  for (const [key, value] of Object.entries(additions)) {
    append(target, key, value);
  }
  return { candidate, additions };
}
