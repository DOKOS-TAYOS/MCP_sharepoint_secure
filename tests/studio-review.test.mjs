import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parsePolicy } from "../dist/config.js";
import { authorize } from "../dist/policy.js";
import {
  compareDocuments,
  reviewStudioPolicy,
} from "../dist/studio-review.js";
import { parseConfigText } from "../dist/yaml.js";

const fixture = (name) =>
  readFileSync(new URL(`../config/${name}`, import.meta.url), "utf8");

test("offline review uses the canonical authorization decision", () => {
  const policy = fixture("policy.example.yaml");
  const scenario = fixture("request.example.json");
  const result = reviewStudioPolicy(JSON.stringify({ policy, scenario }));
  assert.deepEqual(
    result.simulation.decision,
    authorize(parsePolicy(parseConfigText(policy)), parseConfigText(scenario)),
  );
  assert.equal(result.native_permissions_verified, false);
  assert.equal(result.provider_writes_enabled, false);
  assert.throws(() =>
    reviewStudioPolicy(JSON.stringify({ policy, scenario: "{}" })),
  );
});

test("structural review ignores mapping order but preserves rule order", () => {
  assert.deepEqual(compareDocuments({ b: 2, a: 1 }, { a: 1, b: 2 }), []);
  assert.deepEqual(
    compareDocuments({ a: [1, 2], b: true }, { a: [2, 1], c: true }),
    [
      { path: ["a"], before: [1, 2], after: [2, 1] },
      { path: ["b"], before: true },
      { path: ["c"], after: true },
    ],
  );
  const policy = fixture("policy.example.yaml");
  assert.deepEqual(
    reviewStudioPolicy(JSON.stringify({ policy, baseline: policy })).changes,
    [],
  );
  assert.throws(() =>
    reviewStudioPolicy(JSON.stringify({ policy, baseline: "{}" })),
  );
});
