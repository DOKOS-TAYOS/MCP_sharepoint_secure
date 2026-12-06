import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { createLocalAssistant, localAiSettings } from "../dist/studio-ai.js";

const policy = {
  version: 1,
  tenant_id: "11111111-1111-1111-1111-111111111111",
  default: "deny",
  resources: {},
  roles: {},
  assignments: { users: {}, groups: {} },
};

test("local assistant is disabled unless both settings are explicit", () => {
  assert.equal(localAiSettings({}), undefined);
  assert.throws(() => localAiSettings({ STUDIO_LOCAL_AI_PORT: "8080" }));
  assert.throws(() =>
    localAiSettings({
      STUDIO_LOCAL_AI_PORT: "https://example.test",
      STUDIO_LOCAL_AI_MODEL: "local",
    }),
  );
});

test("loopback assistant returns validated proposals and rejects unsafe responses", async (t) => {
  let proposed = policy;
  let redirect = false;
  let extra = {};
  let finish = "stop";
  let raw;
  let calls = 0;
  const server = createServer(async (req, res) => {
    calls++;
    assert.equal(req.url, "/v1/chat/completions");
    for await (const _chunk of req) {
      // Consume the bounded request before responding.
    }
    if (redirect) {
      res.writeHead(302, { Location: "http://127.0.0.1:1/" });
      res.end();
      return;
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: finish,
            message: { content: raw ?? JSON.stringify(proposed), ...extra },
          },
        ],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const ask = createLocalAssistant({
    port: server.address().port,
    model: "fixture",
  });
  const request = JSON.stringify({
    policy: JSON.stringify(policy),
    instruction: "No changes.",
  });
  const result = await ask(request);
  assert.deepEqual(result.changes, []);
  assert.equal(result.native_permissions_verified, false);
  assert.equal(calls, 1);
  proposed = { ...policy, default: "allow" };
  await assert.rejects(ask(request));
  proposed = {
    ...policy,
    tenant_id: "22222222-2222-2222-2222-222222222222",
  };
  await assert.rejects(ask(request));
  redirect = true;
  await assert.rejects(ask(request));
  assert.equal(calls, 4);
  await assert.rejects(ask("{}"));
  assert.equal(calls, 4);
  redirect = false;
  proposed = policy;
  for (const fields of [
    { tool_calls: [{ type: "function" }] },
    { function_call: { name: "fixture" } },
    { refusal: "Rejected" },
  ]) {
    extra = fields;
    await assert.rejects(ask(request));
  }
  extra = {};
  finish = "length";
  await assert.rejects(ask(request));
  finish = "stop";
  raw = JSON.stringify(policy).replace(
    '"version":1',
    '"version":1,"version":1',
  );
  await assert.rejects(ask(request));
  raw = undefined;
  assert.deepEqual((await ask(request)).changes, []);
});
