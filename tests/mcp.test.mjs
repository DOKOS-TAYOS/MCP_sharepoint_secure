import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parsePolicy } from "../dist/config.js";
import { createMcpHttpServer } from "../dist/server.js";

const tenant = "11111111-1111-1111-1111-111111111111";
const audience = "22222222-2222-2222-2222-222222222222";
const firstUser = "33333333-3333-3333-3333-333333333333";
const secondUser = "44444444-4444-4444-4444-444444444444";
const firstDrive = "b!library-one";
const secondDrive = "b!library-two";
const graph = "https://graph.microsoft.com";
const downloadHost = "fixture.sharepoint.com";
const folder = { drive_id: firstDrive, item_id: "scope" };
const allowed = { drive_id: firstDrive, item_id: "allowed" };
const denied = {
  isError: true,
  content: [
    { type: "text", text: "SharePoint operation unavailable or denied." },
  ],
};
const originalText = "demo\n";

const policy = parsePolicy({
  version: 1,
  default: "deny",
  tenant_id: tenant,
  resources: {
    one: { ...folder, kind: "folder", recursive: true },
    two: {
      drive_id: secondDrive,
      item_id: "root",
      kind: "folder",
      recursive: true,
    },
  },
  roles: {
    one: {
      allow: [
        {
          resource: "one",
          operations: ["list", "search", "get_metadata", "read"],
          extensions: ["txt", "csv"],
          constraints: { max_file_bytes: 64 },
        },
      ],
    },
    two: { allow: [{ resource: "two", operations: ["list"] }] },
  },
  assignments: {
    users: { [firstUser]: ["one"], [secondUser]: ["two"] },
    groups: {},
  },
});

/** @param {string} drive @param {string} id @param {string} name @param {string} [parent] @param {boolean} isFolder @returns {object} */
function driveItem(drive, id, name, parent, isFolder = false) {
  return {
    id,
    name,
    eTag: `${id}-version-1`,
    ...(isFolder ? { folder: {} } : { file: {}, size: originalText.length }),
    ...(parent
      ? { parentReference: { driveId: drive, id: parent } }
      : { root: {} }),
  };
}

/**
 * @typedef {{
 *   content?: () => Response,
 *   afterContent?: (item: object) => void,
 *   download?: string,
 *   next?: string,
 * }} FixtureOptions
 */

/** @param {import("node:test").TestContext} context @param {FixtureOptions} options */
async function fixture(context, options = {}) {
  const firstItems = {
    root: driveItem(firstDrive, "root", "Library", undefined, true),
    scope: driveItem(firstDrive, "scope", "Shared", "root", true),
    other: driveItem(firstDrive, "other", "Other folder", "root", true),
    nested: driveItem(firstDrive, "nested", "Nested", "scope", true),
    allowed: driveItem(firstDrive, "allowed", "Report.txt", "scope"),
    csv: driveItem(firstDrive, "csv", "Quarterly Report.csv", "nested"),
    wrong: driveItem(firstDrive, "wrong", "Hidden.xlsx", "scope"),
    moved: driveItem(firstDrive, "moved", "Private Report.txt", "other"),
    external: {
      ...driveItem(firstDrive, "external", "External Report.txt", "scope"),
      remoteItem: {},
    },
    cross: driveItem(secondDrive, "cross", "Cross-drive Report.txt", "scope"),
    native: driveItem(
      firstDrive,
      "native",
      "Native Denial Report.txt",
      "scope",
    ),
    large: {
      ...driveItem(firstDrive, "large", "Large.txt", "scope"),
      size: 65,
    },
    missingTag: {
      ...driveItem(firstDrive, "missingTag", "No version.txt", "scope"),
      eTag: null,
    },
    cycleA: driveItem(firstDrive, "cycleA", "A", "cycleB", true),
    cycleB: driveItem(firstDrive, "cycleB", "B", "cycleA", true),
  };
  const secondItems = {
    root: driveItem(secondDrive, "root", "Library Two", undefined, true),
    allowed: driveItem(secondDrive, "allowed", "Second Library.txt", "root"),
  };
  const calls = [];
  const audits = [];
  let base;
  const server = createMcpHttpServer(
    {
      policy,
      get publicUrl() {
        return base;
      },
      audience,
      downloadHosts: new Set([downloadHost]),
    },
    {
      authenticate: async (assertion) => {
        if (!["first", "second"].includes(assertion))
          throw new Error("Untrusted credential.");
        return {
          assertion,
          identity: {
            tenant_id: tenant,
            user_id: assertion === "first" ? firstUser : secondUser,
            group_ids: null,
          },
        };
      },
      exchange: async (assertion) => `delegated-${assertion}`,
      audit: (tool, outcome) => audits.push({ tool, outcome }),
      fetcher: async (input, init) => {
        const url = new URL(input);
        const authorization = new Headers(init.headers).get("authorization");
        calls.push({
          url,
          authorization,
          method: init.method,
          redirect: init.redirect,
        });
        assert.equal(init.redirect, "manual");
        assert.equal(init.method, "GET");
        if (url.hostname === downloadHost) {
          assert.equal(authorization, null);
          const content = options.content?.() ?? new Response(originalText);
          options.afterContent?.(firstItems);
          return content;
        }
        assert.equal(url.origin, graph);
        const [, version, drives, drive, items, item, action] =
          url.pathname.split("/");
        assert.deepEqual([version, drives, items], ["v1.0", "drives", "items"]);
        if (drive === firstDrive)
          assert.equal(authorization, "Bearer delegated-first");
        else if (drive === secondDrive)
          assert.equal(authorization, "Bearer delegated-second");
        else assert.fail("Unexpected drive access.");
        const data =
          Object.hasOwn(firstItems, item) && drive === firstDrive
            ? firstItems[item]
            : Object.hasOwn(secondItems, item) && drive === secondDrive
              ? secondItems[item]
              : undefined;
        if (!data || item === "native")
          return new Response("sensitive upstream message", { status: 403 });
        if (action === "children") {
          if (drive === secondDrive)
            return Response.json({ value: [{ id: "allowed" }] });
          if (item === "nested")
            return Response.json({ value: [{ id: "csv" }] });
          assert.equal(item, "scope");
          if (url.searchParams.has("$skiptoken"))
            return Response.json({
              value: [{ id: "allowed" }, { id: "nested" }, { id: "allowed" }],
            });
          const next = new URL(url);
          next.searchParams.set("$skiptoken", "opaque-page-key");
          return Response.json({
            value: ["wrong", "moved", "external", "native", "cross"].map(
              (id) => ({
                id,
                name: "untrusted candidate name",
                webUrl: "https://untrusted.invalid",
              }),
            ),
            "@odata.nextLink": options.next ?? next.href,
          });
        }
        if (action === "content") {
          return new Response("", {
            status: 302,
            headers: {
              Location:
                options.download ??
                `https://${downloadHost}/download?secret=private-ticket`,
            },
          });
        }
        return Response.json(data);
      },
    },
  );
  // The endpoint's address is fixed before the route handler starts accepting requests.
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = new URL(`http://127.0.0.1:${server.address().port}/mcp`);
  context.after(() => new Promise((resolve) => server.close(resolve)));

  /** @param {string} user @returns {Promise<Client>} */
  async function connect(user = "first") {
    const client = new Client({ name: "integration-tests", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(base, {
      requestInit: { headers: { Authorization: `Bearer ${user}` } },
    });
    context.after(() => client.close());
    await client.connect(transport);
    return client;
  }
  return { base, calls, audits, connect };
}

for (const download of [
  "https://different.sharepoint.com/download",
  `http://${downloadHost}/download`,
  `https://username@${downloadHost}/download`,
]) {
  test(`read denies an unapproved download URL (${download})`, async (context) => {
    const { connect, calls } = await fixture(context, { download });
    const client = await connect();
    assert.deepEqual(
      await client.callTool({ name: "read_file", arguments: allowed }),
      denied,
    );
    assert.ok(calls.every((call) => call.url.origin === graph));
  });
}

test("the official SDK exposes four read-only tools and filters list/search across internal pages", async (context) => {
  const { connect, calls, audits } = await fixture(context);
  const client = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "get_metadata",
    "list_files",
    "read_file",
    "search_files",
  ]);
  assert.ok(
    tools.every(
      (tool) =>
        tool.annotations.readOnlyHint && !tool.annotations.destructiveHint,
    ),
  );
  const list = await client.callTool({ name: "list_files", arguments: folder });
  assert.deepEqual(
    list.structuredContent.items.map((item) => item.name),
    ["Report.txt", "Nested"],
  );
  assert.ok(
    list.structuredContent.items.every(
      (item) => !Object.hasOwn(item, "size_bytes"),
    ),
  );
  const search = await client.callTool({
    name: "search_files",
    arguments: { ...folder, query: "REPORT" },
  });
  assert.deepEqual(
    search.structuredContent.items.map((item) => item.name),
    ["Report.txt", "Quarterly Report.csv"],
  );
  assert.doesNotMatch(
    JSON.stringify({ list, search }),
    /private|external|untrusted|opaque-page-key|webUrl|nextLink/i,
  );
  const get = await client.callTool({
    name: "get_metadata",
    arguments: allowed,
  });
  assert.deepEqual(get.structuredContent, {
    item: {
      ...allowed,
      name: "Report.txt",
      kind: "file",
      size_bytes: originalText.length,
    },
  });
  const read = await client.callTool({ name: "read_file", arguments: allowed });
  assert.deepEqual(read.structuredContent, {
    text: originalText,
  });
  assert.doesNotMatch(JSON.stringify(read), /private-ticket|delegated-first/);
  assert.ok(
    calls.some(
      (call) =>
        call.url.hostname === downloadHost && call.authorization === null,
    ),
  );
  assert.deepEqual(
    audits.map((event) => event.outcome),
    ["success", "success", "success", "success"],
  );
});

test("two identities stay in separate libraries and Graph sees only their delegated tokens", async (context) => {
  const { connect, calls } = await fixture(context);
  const first = await connect();
  const second = await connect("second");
  const ref = { ...allowed, drive_id: secondDrive };
  assert.deepEqual(
    await first.callTool({ name: "read_file", arguments: ref }),
    denied,
  );
  assert.deepEqual(
    await second.callTool({ name: "read_file", arguments: allowed }),
    denied,
  );
  assert.equal(calls.length, 0);
  const result = await second.callTool({
    name: "list_files",
    arguments: { ...ref, item_id: "root" },
  });
  assert.deepEqual(
    result.structuredContent.items.map((item) => item.name),
    ["Second Library.txt"],
  );
  const before = calls.length;
  assert.deepEqual(
    await second.callTool({ name: "get_metadata", arguments: ref }),
    denied,
  );
  assert.deepEqual(
    await second.callTool({ name: "read_file", arguments: ref }),
    denied,
  );
  assert.equal(calls.length, before);
  assert.ok(
    calls.every((call) => call.authorization === "Bearer delegated-second"),
  );
});

test("direct calls reject moved, external, cross-drive, cyclic, oversized and natively inaccessible targets", async (context) => {
  const { connect, calls } = await fixture(context);
  const client = await connect();
  for (const item_id of [
    "wrong",
    "moved",
    "external",
    "cross",
    "native",
    "large",
    "missingTag",
    "cycleA",
  ]) {
    assert.deepEqual(
      await client.callTool({
        name: "read_file",
        arguments: { ...allowed, item_id },
      }),
      denied,
    );
  }
  assert.deepEqual(
    await client.callTool({
      name: "list_files",
      arguments: { ...folder, item_id: "other" },
    }),
    denied,
  );
  assert.deepEqual(
    await client.callTool({
      name: "search_files",
      arguments: { ...folder, item_id: "other", query: "report" },
    }),
    denied,
  );
  assert.ok(
    !calls.some((call) => /\/(content|children)$/.test(call.url.pathname)),
  );
  const before = calls.length;
  const injected = await client.callTool({
    name: "get_metadata",
    arguments: { ...allowed, ancestry: ["scope"] },
  });
  assert.equal(injected.isError, true);
  assert.equal(calls.length, before);
});

for (const [label, change] of Object.entries({
  "an item move": (items) => {
    items.allowed.parentReference.id = "other";
  },
  "a folder move": (items) => {
    items.scope.parentReference.id = "other";
  },
  "a same-size edit": (items) => {
    items.allowed.eTag = "version-2";
  },
  "a rename to a denied extension": (items) => {
    items.allowed.name = "Report.pdf";
  },
})) {
  test(`read discards downloaded bytes after ${label}`, async (context) => {
    const { connect } = await fixture(context, { afterContent: change });
    const client = await connect();
    assert.deepEqual(
      await client.callTool({ name: "read_file", arguments: allowed }),
      denied,
    );
  });
}

for (const [label, content] of Object.entries({
  "an oversized streamed body": () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("too many bytes"));
          controller.close();
        },
      }),
    ),
  "a shorter body": () => new Response("abc"),
  "invalid UTF-8 bytes": () => new Response(Uint8Array.from([255, 0, 0, 0, 0])),
  "binary control characters": () =>
    new Response(Uint8Array.from([65, 66, 0, 68, 69])),
  "a second redirect": () =>
    new Response(null, {
      status: 302,
      headers: { Location: "https://foreign.invalid/" },
    }),
  "partial content": () => new Response(originalText, { status: 206 }),
})) {
  test(`read rejects ${label}`, async (context) => {
    const { connect, calls } = await fixture(context, { content });
    const client = await connect();
    assert.deepEqual(
      await client.callTool({ name: "read_file", arguments: allowed }),
      denied,
    );
    assert.ok(!calls.some((call) => call.url.hostname === "foreign.invalid"));
  });
}

for (const next of [
  "https://example.invalid/anything",
  `${graph}/v1.0/drives/${secondDrive}/items/root/children`,
  `${graph}/v1.0/drives/${firstDrive}/items/scope/children?$expand=children`,
]) {
  test(`list rejects a paging link outside its approved route (${new URL(next).pathname})`, async (context) => {
    const { connect, calls } = await fixture(context, { next });
    const client = await connect();
    assert.deepEqual(
      await client.callTool({ name: "list_files", arguments: folder }),
      denied,
    );
    assert.ok(!calls.some((call) => call.url.href === next));
  });
}

/** @param {URL} url @param {object} headers @returns {Promise<number | undefined>} */
async function rawPost(url, headers) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      { method: "POST", headers },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    request.on("error", reject);
    request.end();
  });
}

test("HTTP discovery, bearer challenges, Host/Origin checks and request limits work without Graph", async (context) => {
  const { base, calls } = await fixture(context);
  const challenge = await fetch(base, { method: "POST" });
  assert.equal(challenge.status, 401);
  const metadataUrl = new URL(
    "/.well-known/oauth-protected-resource/mcp",
    base,
  );
  assert.equal(
    challenge.headers.get("www-authenticate"),
    `Bearer resource_metadata="${metadataUrl.href}"`,
  );
  const discovery = await fetch(metadataUrl);
  assert.equal(discovery.status, 200);
  assert.equal((await discovery.json()).resource, base.href);
  assert.equal(await rawPost(base, { Host: "unexpected.invalid" }), 403);
  assert.equal(
    await rawPost(base, { Origin: "https://unexpected.invalid" }),
    403,
  );
  assert.equal(
    await rawPost(base, { Authorization: ["Bearer first", "Bearer second"] }),
    401,
  );
  assert.equal((await fetch(base)).status, 405);
  const headers = {
    Authorization: "Bearer first",
    "Content-Type": "application/json",
  };
  assert.equal(
    (await fetch(base, { method: "POST", headers, body: "[{}]" })).status,
    400,
  );
  assert.equal(
    (await fetch(base, { method: "POST", headers, body: " ".repeat(16385) }))
      .status,
    413,
  );
  assert.equal(
    (
      await fetch(base, {
        method: "POST",
        headers: { ...headers, "Content-Encoding": "gzip" },
        body: "{}",
      })
    ).status,
    415,
  );
  assert.equal(calls.length, 0);
});
