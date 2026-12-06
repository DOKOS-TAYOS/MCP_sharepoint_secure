import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePolicy } from "../dist/config.js";
import { parseStudioCsv } from "../dist/studio-csv.js";
import { proposeCsv } from "../studio/csv-import.mjs";

const base = () => ({
  version: 1,
  tenant_id: "11111111-1111-1111-1111-111111111111",
  default: "deny",
  resources: {},
  roles: {},
  assignments: { users: {}, groups: {} },
});

test("CSV parsing preserves IDs and handles quoting and delimiters", () => {
  assert.deepEqual(parseStudioCsv('id;name\r\n001;"a;b"\r\n', ";"), {
    headers: ["id", "name"],
    rows: [["001", "a;b"]],
  });
  for (const invalid of ["a,a\n1,2", "a,b\n1", 'a\n"unclosed', "a\n"]) {
    assert.throws(() => parseStudioCsv(invalid, ","));
  }
  assert.throws(() => parseStudioCsv(`a\n${"x\n".repeat(501)}`, ","));
});

test("CSV proposes additions without mutating or overwriting the base", () => {
  const original = base();
  const resourceMapping = { alias: 0, drive_id: 1, item_id: 2, kind: 3 };
  const { candidate } = proposeCsv(
    original,
    "resources",
    [["reports", "drive", "item", "folder"]],
    resourceMapping,
  );
  assert.deepEqual(original, base());
  assert.doesNotThrow(() => parsePolicy(candidate));
  assert.throws(() =>
    proposeCsv(
      candidate,
      "resources",
      [["reports", "other", "item", "file"]],
      resourceMapping,
    ),
  );
  const roles = proposeCsv(
    candidate,
    "roles",
    [
      ["reader", "reports", "list"],
      ["reader", "reports", "get_metadata"],
    ],
    { alias: 0, resource: 1, operations: 2 },
  ).candidate;
  const user = "22222222-2222-2222-2222-222222222222";
  const assigned = proposeCsv(roles, "users", [[user, "reader"]], {
    id: 0,
    roles: 1,
  }).candidate;
  assert.doesNotThrow(() => parsePolicy(assigned));
  assert.throws(() =>
    proposeCsv(assigned, "users", [[user, "reader"]], { id: 0, roles: 1 }),
  );
  const unknown = proposeCsv(roles, "users", [[user, "unknown"]], {
    id: 0,
    roles: 1,
  }).candidate;
  assert.throws(() => parsePolicy(unknown));
});

test("CSV rejects conflicting rows, reserved keys and ambiguous mappings", () => {
  const mapping = { alias: 0, resource: 1, operations: 2 };
  const row = ["reader", "reports", "list"];
  assert.throws(() => proposeCsv(base(), "roles", [row, row], mapping));
  assert.throws(() =>
    proposeCsv(base(), "roles", [["__proto__", "reports", "list"]], mapping),
  );
  assert.throws(() =>
    proposeCsv(base(), "roles", [row], { ...mapping, resource: 0 }),
  );
  assert.throws(() =>
    proposeCsv({ ...base(), version: 2 }, "groups", [["id", "reader"]], {
      id: 0,
      roles: 1,
    }),
  );
});
