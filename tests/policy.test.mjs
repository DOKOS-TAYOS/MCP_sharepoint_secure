import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePolicy } from "../dist/config.js";
import { authorize, MAX_FILE_BYTES } from "../dist/policy.js";

const raw = JSON.parse(readFileSync(new URL("../config/policy.example.json", import.meta.url), "utf8"));
const example = JSON.parse(readFileSync(new URL("../config/request.example.json", import.meta.url), "utf8"));
const policy = parsePolicy(raw);
const group = "33333333-3333-3333-3333-333333333333";
const stranger = "44444444-4444-4444-4444-444444444444";
const append = {
  identity: { ...example.identity, user_id: stranger, group_ids: [group] },
  target: { ...example.target, item_id: "results-id", name: "results.csv", ancestors: [] },
  operation: "append_csv", row_count: 2,
};

for (const [name, request, allowed] of [
  ["authorized descendant read", example, true],
  ["different tenant", { ...example, identity: { ...example.identity, tenant_id: stranger } }, false],
  ["unassigned user", { ...example, identity: { ...example.identity, user_id: stranger } }, false],
  ["invalid identity", { ...example, identity: null }, false],
  ["unknown groups preserve direct grants", example, true],
  ["different drive", { ...example, target: { ...example.target, drive_id: "other" } }, false],
  ["missing allowed ancestor", { ...example, target: { ...example.target, ancestors: [] } }, false],
  ["similar ancestor is not a match", { ...example, target: { ...example.target, ancestors: ["reports-id-other"] } }, false],
  ["external target", { ...example, target: { ...example.target, external: true } }, false],
  ["missing external flag", { ...example, target: { ...example.target, external: undefined } }, false],
  ["path instead of identifier", { ...example, target: { ...example.target, item_id: "../private" } }, false],
  ["invalid ancestor cycle", { ...example, target: { ...example.target, ancestors: ["report-id", "reports-id"] } }, false],
  ["duplicate ancestors", { ...example, target: { ...example.target, ancestors: ["reports-id", "reports-id"] } }, false],
  ["unsupported extension", { ...example, target: { ...example.target, name: "report.exe" } }, false],
  ["double extension", { ...example, target: { ...example.target, name: "report.csv.exe" } }, false],
  ["case-insensitive extension", { ...example, target: { ...example.target, name: "report.CSV" } }, true],
  ["folder is not readable content", { ...example, target: { ...example.target, kind: "folder" } }, false],
  ["missing size", { ...example, target: { ...example.target, size_bytes: undefined } }, false],
  ["negative size", { ...example, target: { ...example.target, size_bytes: -1 } }, false],
  ["file size limit", { ...example, target: { ...example.target, size_bytes: 1048577 } }, false],
  ["metadata independently granted", { ...example, operation: "get_metadata" }, true],
  ["unsupported operation", { ...example, operation: "delete" }, false],
  ["append grant on exact CSV", append, true],
  ["append grant does not imply read", { ...append, operation: "read", row_count: undefined }, false],
  ["append grant does not imply overwrite", { ...append, operation: "replace_file" }, false],
  ["append grant not inherited by other items", { ...append, target: { ...append.target, item_id: "another" } }, false],
  ["append requires CSV name", { ...append, target: { ...append.target, name: "results.txt" } }, false],
  ["append requires actual row count", { ...append, row_count: undefined }, false],
  ["append rejects empty input", { ...append, row_count: 0 }, false],
  ["append row limit", { ...append, row_count: 101 }, false],
  ["append rejects fractional count", { ...append, row_count: 1.5 }, false],
  ["unresolved group grants nothing", { ...append, identity: { ...append.identity, group_ids: null } }, false],
  ["invalid group ID invalidates identity", { ...append, identity: { ...append.identity, group_ids: ["admin", group] } }, false],
  ["read-only user cannot append", { ...append, identity: example.identity }, false],
]) {
  test(name, () => assert.equal(authorize(policy, request).allowed, allowed));
}

test("folder grants are nonrecursive unless explicitly enabled", () => {
  const config = structuredClone(raw);
  delete config.resources.reports.recursive;
  const restricted = parsePolicy(config);
  assert.equal(authorize(restricted, example).allowed, false);
  assert.equal(authorize(restricted, { ...example, operation: "list", target: { ...example.target, item_id: "reports-id", kind: "folder", name: "Reports", ancestors: [] } }).allowed, true);
});
test("rules are alternatives, never mix an extension grant and a size grant", () => {
  const config = structuredClone(raw);
  config.roles.reviewer.allow = [
    { resource: "reports", operations: ["read"], extensions: ["txt"], constraints: { max_file_bytes: 100 } },
    { resource: "reports", operations: ["read"], extensions: ["csv"], constraints: { max_file_bytes: 1000 } },
  ];
  assert.equal(authorize(parsePolicy(config), example).allowed, false);
});
test("matched append returns constraints for downstream validation", () => {
  const decision = authorize(policy, append);
  assert.equal(decision.allowed, true);
  assert.deepEqual(decision.constraints.columns, ["date", "experiment", "result"]);
  assert.equal(decision.constraints.max_rows_per_call, 100);
});
test("policy is immutable and detached from input", () => {
  const source = structuredClone(raw);
  const parsed = parsePolicy(source);
  source.resources.reports.item_id = "other";
  assert.equal(authorize(parsed, example).allowed, true);
  assert.throws(() => { parsed.roles.reviewer[0].operations.push("append_csv"); }, TypeError);
  assert.throws(() => { parsed.resources.reports.item_id = "other"; }, TypeError);
});
for (const [name, mutate] of [
  ["unsupported version", x => { x.version = 2; }],
  ["allow by default", x => { x.default = "allow"; }],
  ["unknown top-level field", x => { x.admin = true; }],
  ["unknown nested field", x => { x.resources.reports.site = "unresolved"; }],
  ["bad tenant", x => { x.tenant_id = "common"; }],
  ["unknown resource", x => { x.roles.reviewer.allow[0].resource = "missing"; }],
  ["unknown operation", x => { x.roles.reviewer.allow[0].operations.push("delete"); }],
  ["unknown role", x => { x.assignments.users[example.identity.user_id].push("missing"); }],
  ["missing content size cap", x => { delete x.roles.reviewer.allow[0].constraints; }],
  ["excessive file cap", x => { x.roles.reviewer.allow[0].constraints.max_file_bytes = MAX_FILE_BYTES + 1; }],
  ["wildcard extension", x => { x.roles.reviewer.allow[0].extensions = ["*"]; }],
  ["recursive exact file", x => { x.resources.experiments.recursive = true; }],
  ["append on recursive folder", x => { x.roles.researcher.allow[0].resource = "reports"; }],
  ["append without columns", x => { delete x.roles.researcher.allow[0].constraints.columns; }],
  ["duplicate columns", x => { x.roles.researcher.allow[0].constraints.columns = ["a", "a"]; }],
  ["extra extension on append", x => { x.roles.researcher.allow[0].extensions.push("txt"); }],
  ["unknown constraint", x => { x.roles.researcher.allow[0].constraints.skip_validation = true; }],
  ["prototype key", x => { Object.defineProperty(x.resources, "__proto__", { enumerable: true, value: x.resources.reports }); }],
]) {
  test(`configuration rejects ${name}`, () => {
    const config = structuredClone(raw);
    mutate(config);
    assert.throws(() => parsePolicy(config));
  });
}
test("empty policy denies by default", () => {
  const config = { version: 1, default: "deny", tenant_id: raw.tenant_id, resources: {}, roles: {}, assignments: { users: {}, groups: {} } };
  assert.equal(authorize(parsePolicy(config), example).allowed, false);
});
test("malformed request is denied", () => assert.equal(authorize(policy, null).allowed, false));
test("sparse group membership is rejected", () => assert.equal(authorize(policy, { ...example, identity: { ...example.identity, group_ids: Array(1) } }).allowed, false));
