import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { loadPolicy, parseConfigText } from "../dist/yaml.js";

test("the YAML example validates through the same policy loader used by the CLI and server", () => {
  const path = "config/policy.example.yaml";
  const policy = loadPolicy(path);
  assert.equal(policy.version, 1);
  assert.equal(policy.default, "deny");
  const validation = spawnSync(
    process.execPath,
    ["src/cli.mjs", "validate", path],
    { encoding: "utf8" },
  );
  assert.equal(validation.status, 0, validation.stderr);
});

for (const [label, data] of Object.entries({
  "duplicate YAML keys": "name: one\nname: two",
  "duplicate JSON keys": '{"name": "one", "name": "two"}',
  "duplicate JSON keys after decoding": '{"name": "one", "\\u006eame": "two"}',
  "tagged scalar": "name: !!str 3",
  "custom tag": "name: !secret value",
  "anchors and aliases": "name: &anchor value\nother: *anchor",
  "merge keys": "name: { <<: { key: value } }",
  "multiple documents": "name: one\n---\nname: two",
  "complex keys": "? [one, two]\n: value",
  "numeric key": "{ 1: one }",
  "prototype key": '{"name": {"__proto__": {}}}',
  "legacy version directive": "%YAML 1.1\n---\nname: yes",
  "high nesting": `${"[".repeat(32)}value${"]".repeat(32)}`,
  "too many nodes": `[${"1,".repeat(16_384)}1]`,
  "excessive byte length": "#".repeat(256 * 1024 + 1),
})) {
  test(`strict configuration rejects ${label}`, () => {
    assert.throws(
      () => parseConfigText(data),
      /^Error: Invalid or oversized YAML\/JSON document\.$/,
    );
  });
}

test("configuration files are bounded and strictly UTF-8", () => {
  const folder = mkdtempSync(join(tmpdir(), "sharepoint-policy-"));
  const file = join(folder, "policy.local.yaml");
  try {
    writeFileSync(file, Buffer.alloc(256 * 1024 + 1));
    assert.throws(() => loadPolicy(file), /oversized/);
    writeFileSync(file, Buffer.from([255, 254, 0]));
    assert.throws(() => loadPolicy(file));
  } finally {
    rmSync(file);
    rmdirSync(folder);
  }
});
