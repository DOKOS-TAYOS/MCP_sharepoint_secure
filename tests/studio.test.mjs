import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { request } from "node:http";
import { test } from "node:test";
import { createStudioServer } from "../dist/studio.js";

test("Studio validates and exports policies without native access", async (t) => {
  const server = createStudioServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (body, headers = {}) =>
    fetch(`${origin}/api/validate`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "text/plain;charset=UTF-8",
        ...headers,
      },
      body,
    });

  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(
    page.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );

  for (const filename of [
    "policy.example.yaml",
    "policy.google.example.yaml",
  ]) {
    const source = readFileSync(
      new URL(`../config/${filename}`, import.meta.url),
      "utf8",
    );
    const result = await send(source);
    assert.equal(result.status, 200);
    const payload = await result.json();
    assert.equal(payload.native_permissions_verified, false);
    assert.equal((await send(payload.document)).status, 200);
  }

  assert.equal((await send("version: 1\nversion: 2")).status, 400);
  assert.equal((await send("x".repeat(256 * 1024 + 1))).status, 413);
  assert.equal(
    (await send("{}", { Origin: "https://example.test" })).status,
    403,
  );
  // Fetch may replace a caller-supplied Host header. Use the HTTP client
  // to exercise the exact header received by the server.
  const wrongHost = await new Promise((resolve, reject) => {
    const req = request(
      origin,
      { headers: { Host: "example.test" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(wrongHost, 403);
  assert.equal(
    (await send("{}", { "Content-Type": "application/json" })).status,
    403,
  );
  assert.equal((await fetch(`${origin}/src/config.ts`)).status, 404);
});

test("Studio CSV endpoints retain local request protections", async (t) => {
  const server = createStudioServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (body, headers = {}) =>
    fetch(`${origin}/api/csv-semicolon`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "text/plain;charset=UTF-8",
        ...headers,
      },
      body,
    });
  const result = await send("id;roles\n001;reader");
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    headers: ["id", "roles"],
    rows: [["001", "reader"]],
  });
  assert.equal((await send("a;a\n1;2")).status, 400);
  assert.equal((await send("x".repeat(256 * 1024 + 1))).status, 413);
  assert.equal(
    (await send("id;roles\n001;reader", { Origin: "https://example.test" }))
      .status,
    403,
  );
});

test("optional AI routes are disabled by default", async (t) => {
  const server = createStudioServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const catalog = await (await fetch(`${origin}/api/catalog`)).json();
  assert.equal(catalog.local_assistant_enabled, false);
  assert.equal(catalog.cloud_assistant_enabled, false);
  for (const route of ["/api/assistant", "/api/cloud"]) {
    const response = await fetch(origin + route, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "text/plain;charset=UTF-8",
      },
      body: "{}",
    });
    assert.equal(response.status, 403);
  }
});
