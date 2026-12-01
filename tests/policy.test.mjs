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


const restrictionRequest = {
  ...example,
  target: { ...example.target, ancestor_names: ["Reports"], mime_type: "text/plain", sharing: "private" },
};
const evaluate = (restrictions, request = restrictionRequest) =>
  authorize(parsePolicy({ ...raw, restrictions }), request);

for (const [name, restrictions, request, allowed, reason] of [
  ["allow does not grant access", { drives: { allow: ["drive-demo"] } }, { ...restrictionRequest, identity: { ...example.identity, user_id: stranger } }, false, "no_matching_rule"],
  ["resource allow", { resources: { allow: ["reports"] } }, restrictionRequest, true, "matching_rule"],
  ["resource deny overrides allow", { resources: { allow: ["reports"], deny: ["reports"] } }, restrictionRequest, false, "restricted_resource"],
  ["resource whitelist excludes other resources", { resources: { allow: ["experiments"] } }, restrictionRequest, false, "restricted_resource"],
  ["drive allow", { drives: { allow: ["drive-demo"] } }, restrictionRequest, true, "matching_rule"],
  ["drive deny", { drives: { deny: ["drive-demo"] } }, restrictionRequest, false, "restricted_resource"],
  ["exact case-insensitive name deny", { names: { deny: ["SUMMARY.TXT"] } }, restrictionRequest, false, "restricted_name"],
  ["glob deny", { names: { deny_glob: ["*mary.?xt"] } }, restrictionRequest, false, "restricted_name"],
  ["glob metacharacters are literal except star and question", { names: { deny_glob: ["[a-z]*"] } }, restrictionRequest, true, "matching_rule"],
  ["glob allow with exact alternative", { names: { allow: ["summary.txt"], allow_glob: ["*.csv"] } }, restrictionRequest, true, "matching_rule"],
  ["glob allow excludes other files", { names: { allow_glob: ["*.csv"] } }, restrictionRequest, false, "restricted_name"],
  ["deny beats name allow", { names: { allow_glob: ["*.txt"], deny_glob: ["*mary*"] } }, restrictionRequest, false, "restricted_name"],
  ["ancestor deny", { names: { deny_glob: ["report*"] } }, restrictionRequest, false, "restricted_name"],
  ["missing ancestry evidence", { names: { deny: ["secret"] } }, example, false, "unknown_resource_facts"],
  ["incomplete ancestry evidence", { names: { deny: ["secret"] } }, { ...restrictionRequest, target: { ...restrictionRequest.target, ancestor_names: [] } }, false, "unknown_resource_facts"],
  ["Unicode compatibility normalization", { names: { deny: ["ＳＵＭＭＡＲＹ.txt"] } }, restrictionRequest, false, "restricted_name"],
  ["extension deny", { extensions: { deny: ["txt"] } }, restrictionRequest, false, "restricted_format"],
  ["extension allow", { extensions: { allow: ["txt"] } }, restrictionRequest, true, "matching_rule"],
  ["extension and MIME are conjunctive", { extensions: { allow: ["txt"] }, mime_types: { allow: ["text/csv"] } }, restrictionRequest, false, "restricted_format"],
  ["MIME allow", { mime_types: { allow: ["text/plain"] } }, restrictionRequest, true, "matching_rule"],
  ["missing MIME", { mime_types: { deny: ["text/csv"] } }, example, false, "unknown_resource_facts"],
  ["private with sharing restriction", { sharing: { default: "deny" } }, restrictionRequest, true, "matching_rule"],
  ["unknown sharing even with exception", { sharing: { default: "deny", exceptions: ["reports"] } }, example, false, "unknown_resource_facts"],
  ["shared denied by default", { sharing: { default: "deny" } }, { ...restrictionRequest, target: { ...restrictionRequest.target, sharing: "shared" } }, false, "restricted_sharing"],
  ["explicit shared exception", { sharing: { default: "deny", exceptions: ["reports"] } }, { ...restrictionRequest, target: { ...restrictionRequest.target, sharing: "shared" } }, true, "matching_rule"],
  ["shared blacklist", { sharing: { default: "allow", exceptions: ["reports"] } }, { ...restrictionRequest, target: { ...restrictionRequest.target, sharing: "shared" } }, false, "restricted_sharing"],
  ["sharing exception cannot override other deny", { sharing: { default: "deny", exceptions: ["reports"] }, extensions: { deny: ["txt"] } }, { ...restrictionRequest, target: { ...restrictionRequest.target, sharing: "shared" } }, false, "restricted_format"],
]) {
  test("restrictions: " + name, () => {
    const result = evaluate(restrictions, request);
    assert.equal(result.allowed, allowed);
    assert.equal(result.reason, reason);
  });
}

for (const [name, restrictions] of [
  ["unknown field", { regex: ".*" }],
  ["unsupported regex", { names: { deny_regex: ["(a+)+$"] } }],
  ["empty whitelist", { names: { allow: [] } }],
  ["empty nested filter", { extensions: {} }],
  ["unknown alias", { resources: { deny: ["missing"] } }],
  ["unknown sharing exception", { sharing: { default: "deny", exceptions: ["missing"] } }],
  ["invalid MIME wildcard", { mime_types: { allow: ["text/*"] } }],
  ["invalid sharing mode", { sharing: { default: true } }],
  ["oversized name list", { names: { deny: Array.from({ length: 65 }, (_, i) => String(i)) } }],
  ["oversized glob", { names: { deny_glob: ["*".repeat(256)] } }],
  ["null filter", { drives: null }],
]) {
  test("restriction config rejects " + name, () => {
    assert.throws(() => parsePolicy({ ...raw, restrictions }));
  });
}
test("restriction configuration is immutable", () => {
  const restrictions = { names: { deny_glob: ["*"] } };
  const parsed = parsePolicy({ ...raw, restrictions });
  restrictions.names.deny_glob[0] = "other";
  assert.equal(authorize(parsed, restrictionRequest).allowed, false);
  assert.throws(() => parsed.restrictions.names.deny_glob.push("other"), TypeError);
});

test("aggregate glob budget is enforced", () => {
  const patterns = Array.from({ length: 10 }, (_, index) => String(index) + "a".repeat(220) + "*");
  assert.throws(() => parsePolicy({ ...raw, restrictions: { names: { deny_glob: patterns } } }));
});
test("glob matches repeated stars and Unicode code points", () => {
  const request = { ...restrictionRequest, target: { ...restrictionRequest.target, name: "test😀.txt" } };
  assert.equal(evaluate({ names: { allow_glob: ["**test?.txt"] } }, request).allowed, true);
  assert.equal(evaluate({ names: { allow_glob: ["*test??.txt"] } }, request).allowed, false);
});

test("plugin permission requires explicit enablement, read and matching operation grant", () => {
  const config = structuredClone(raw);
  config.plugins = ["text_statistics"];
  const request = { ...example, operation: "text_statistics" };
  assert.equal(authorize(parsePolicy(config), request).allowed, false);
  config.roles.reviewer.allow[0].operations.push("text_statistics");
  assert.equal(authorize(parsePolicy(config), request).allowed, true);
  config.roles.reviewer.allow[0].operations = ["text_statistics"];
  assert.equal(authorize(parsePolicy(config), request).allowed, false);
  config.roles.reviewer.allow[0].operations.push("read");
  delete config.plugins;
  assert.equal(authorize(parsePolicy(config), request).allowed, false);
});
test("plugin configuration rejects unknown names, duplicates and incompatible grants", () => {
  for (const plugins of [["unknown"], ["text_statistics", "text_statistics"], [], null]) {
    assert.throws(() => parsePolicy({ ...raw, plugins }));
  }
  const config = structuredClone(raw);
  config.plugins = ["validate_csv"];
  config.roles.reviewer.allow[0].operations.push("validate_csv");
  assert.throws(() => parsePolicy(config));
  config.roles.reviewer.allow[0].extensions = ["csv"];
  config.roles.reviewer.allow[0].constraints.columns = ["date"];
  assert.doesNotThrow(() => parsePolicy(config));
});
test("CSV preview is restricted to exact files and validated row counts", () => {
  const config = structuredClone(raw);
  config.plugins = ["preview_append_csv"];
  config.roles.researcher.allow[0].operations.push("preview_append_csv", "read");
  const parsed = parsePolicy(config);
  const request = { ...append, operation: "preview_append_csv" };
  assert.equal(authorize(parsed, request).allowed, true);
  assert.equal(authorize(parsed, { ...request, row_count: 101 }).allowed, false);
  assert.equal(authorize(parsed, { ...request, row_count: undefined }).allowed, false);
  assert.equal(authorize(parsed, { ...request, target: { ...request.target, item_id: "another" } }).allowed, false);
  config.roles.researcher.allow[0].resource = "reports";
  assert.throws(() => parsePolicy(config));
});
