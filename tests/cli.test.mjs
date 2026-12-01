import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

const cwd = new URL("../", import.meta.url);
const run = (...args) => spawnSync(process.execPath, ["src/cli.mjs", ...args], { cwd, encoding: "utf8" });
test("validate example", () => {
  const result = run("validate", "config/policy.example.json");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /offline/);
});
test("explain clearly labels simulation", () => {
  const result = run("explain", "config/policy.example.json", "config/request.example.json");
  assert.equal(result.status, 0);
  const decision = JSON.parse(result.stdout);
  assert.equal(decision.simulation, true);
  assert.equal(decision.native_permissions_verified, false);
  assert.equal(decision.allowed, true);
});
test("invalid invocation fails", () => assert.equal(run("serve").status, 1));
test("missing configuration fails", () => assert.equal(run("validate", "does-not-exist.json").status, 1));

test("init never replaces an existing policy and starts with no grants", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const directory = mkdtempSync(join(tmpdir(), "guard-test-"));
  try {
    const path = join(directory, "policy.json");
    const tenant = "11111111-1111-1111-1111-111111111111";
    assert.equal(run("init", tenant, path).status, 0);
    const before = readFileSync(path, "utf8");
    assert.deepEqual(JSON.parse(before).assignments, { users: {}, groups: {} });
    assert.equal(run("init", tenant, path).status, 1);
    assert.equal(readFileSync(path, "utf8"), before);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test("permissions shows configured grants, not effective Graph grants", () => {
  const result = run("permissions", "config/policy.example.json", "config/identity.example.json");
  assert.equal(result.status, 0);
  const output = JSON.parse(result.stdout);
  assert.equal(output.native_permissions_verified, false);
  assert.deepEqual(output.configured_grants.map(grant => grant.role), ["reviewer"]);
});

test("validate the complete restricted YAML policy", () => {
  const result = run("validate", "config/policy.restricted.example.yaml");
  assert.equal(result.status, 0, result.stderr);
});
test("permissions reports the global restrictions without claiming native access", () => {
  const result = run("permissions", "config/policy.restricted.example.yaml", "config/identity.example.json");
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.native_permissions_verified, false);
  assert.deepEqual(output.restrictions.resources.deny, ["private_archive"]);
});

test("validate Google policy example", () => {
  const result = run("validate", "config/policy.google.example.yaml");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Google Drive/);
});

test("validate and inspect the plugin policy example", () => {
  const path = "config/policy.plugins.example.yaml";
  assert.equal(run("validate", path).status, 0);
  const result = run("plugins", path);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.native_permissions_verified, false);
  assert.equal(output.plugins.length, 3);
  assert.ok(output.plugins.every(plugin => plugin.enabled && plugin.configured_rules === 1 && !plugin.writes));
});
test("doctor reports offline status without credentials or resource IDs", () => {
  const result = run("doctor", "config/policy.google.example.yaml");
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.provider, "google_drive");
  assert.equal(output.native_permissions_verified, false);
  assert.equal(output.provider_writes_enabled, false);
  assert.equal(output.configuration_valid, true);
  assert.ok(output.warnings.some(warning => warning.includes("local single-account")));
});
