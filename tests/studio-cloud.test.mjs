import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parsePolicy } from "../dist/config.js";
import { createCloudAssistant, cloudAiSettings } from "../dist/studio-cloud.js";
import { syntheticPolicy } from "../dist/studio-redact.js";
import { parseConfigText } from "../dist/yaml.js";

test("synthetic policies preserve valid structure and remove custom identifiers", () => {
  for (const name of [
    "policy.example.yaml",
    "policy.restricted.example.yaml",
    "policy.google.example.yaml",
    "policy.plugins.example.yaml",
  ]) {
    const original = parseConfigText(
      readFileSync(new URL(`../config/${name}`, import.meta.url), "utf8"),
    );
    const synthetic = syntheticPolicy(original);
    assert.doesNotThrow(() => parsePolicy(synthetic));
    assert.deepEqual(syntheticPolicy(synthetic), synthetic);
    assert.equal(
      Object.keys(synthetic.resources).length,
      Object.keys(original.resources).length,
    );
    assert.ok(
      Object.keys(synthetic.resources).every((key) =>
        /^resource_\d+$/.test(key),
      ),
    );
  }
});

test("cloud adapter is opt-in, accepts synthetic data only and counts attempts", async () => {
  assert.equal(cloudAiSettings({}), undefined);
  const base = {
    version: 1,
    tenant_id: "11111111-1111-1111-1111-111111111111",
    default: "deny",
    resources: {},
    roles: {},
    assignments: { users: {}, groups: {} },
  };
  const synthetic = syntheticPolicy(base);
  let calls = 0;
  const assistant = createCloudAssistant(
    { model: "fixture", key: "fictional-test-key", requestLimit: 1 },
    async (url, init) => {
      calls++;
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(init.redirect, "error");
      const body = JSON.parse(init.body);
      assert.equal(body.store, false);
      assert.deepEqual(body.tools, []);
      assert.deepEqual(JSON.parse(body.input).current_policy, synthetic);
      return Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: JSON.stringify(synthetic) }],
          },
        ],
      });
    },
  );
  const request = (policy) =>
    JSON.stringify({
      policy: JSON.stringify(policy),
      instruction: "No changes.",
    });
  await assert.rejects(assistant.ask(request(base)));
  assert.equal(calls, 0);
  assert.equal(assistant.remaining(), 1);
  assert.deepEqual((await assistant.ask(request(synthetic))).changes, []);
  assert.equal(assistant.remaining(), 0);
  await assert.rejects(assistant.ask(request(synthetic)));
  assert.equal(calls, 1);
});

test("failed cloud attempts consume the budget without retry or fallback", async () => {
  const policy = syntheticPolicy(
    parseConfigText(
      readFileSync(
        new URL("../config/policy.example.yaml", import.meta.url),
        "utf8",
      ),
    ),
  );
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const assistant = createCloudAssistant(
    { model: "fixture", key: "fictional-test-key", requestLimit: 2 },
    async () => {
      calls++;
      if (calls === 1) {
        await gate;
        return new Response("Rejected", { status: 429 });
      }
      return Response.json({
        status: "completed",
        output: [{ type: "function_call", name: "fixture" }],
      });
    },
  );
  const request = JSON.stringify({
    policy: JSON.stringify(policy),
    instruction: "No changes.",
  });
  const first = assistant.ask(request);
  assert.equal(assistant.remaining(), 1);
  try {
    await assert.rejects(assistant.ask(request));
    assert.equal(calls, 1);
  } finally {
    release();
  }
  await assert.rejects(first);
  await assert.rejects(assistant.ask(request));
  assert.equal(assistant.remaining(), 0);
  await assert.rejects(assistant.ask(request));
  assert.equal(calls, 2);
});
