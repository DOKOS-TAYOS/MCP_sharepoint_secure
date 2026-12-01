import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePolicy } from "../dist/config.js";
import {
  bindGoogleIdentity,
  parseGoogleCredential,
} from "../dist/google-auth.js";
import { GoogleDriveReader } from "../dist/google-drive.js";
import { GoogleMcpClient } from "../dist/google-mcp.js";
import { authorize } from "../dist/policy.js";
import { DocumentService } from "../dist/service.js";

const account = "123456789012345678901";
const email = "owner@example.test";
const otherEmail = "other@example.test";
const identity = {
  provider: "google_drive",
  tenant_id: account,
  user_id: account,
  group_ids: null,
};
const text = "synthetic\n";
const folderMime = "application/vnd.google-apps.folder";
const personal = "my-drive";
const rootId = "actual-root";
const ref = { drive_id: personal, item_id: "report" };
const config = {
  version: 2,
  provider: "google_drive",
  default: "deny",
  account_id: account,
  resources: {
    research: {
      drive_id: personal,
      item_id: "research",
      kind: "folder",
      recursive: true,
    },
    shared: {
      drive_id: "shared-drive",
      item_id: "shared-drive",
      kind: "folder",
      recursive: true,
    },
  },
  roles: {
    researcher: {
      allow: ["research", "shared"].map((resource) => ({
        resource,
        operations: ["list", "search", "get_metadata", "read"],
        extensions: ["txt", "csv"],
        constraints: { max_file_bytes: 4096 },
      })),
    },
  },
  assignments: { users: { [account]: ["researcher"] }, groups: {} },
};

const credential = {
  account_id: account,
  access_token: "fixture-token",
  expires_at: Date.now() + 60_000,
};

/** @param {string} id @param {string} title @param {string} mimeType @param {string} [parentId] */
function file(id, title, mimeType, parentId) {
  return {
    id,
    title,
    mimeType,
    ...(parentId ? { parentId } : {}),
    ...(mimeType === folderMime ? {} : { fileSize: String(text.length) }),
    etag: "version-1",
    owner: email,
    visibility: "PRIVATE",
  };
}

/** @param {number} id @param {object} result */
function response(id, result) {
  return Response.json({
    jsonrpc: "2.0",
    id,
    result: { structuredContent: result },
  });
}

/** @param {object} [options] */
function fixture(options = {}) {
  const files = {
    [rootId]: file(rootId, "My Drive", folderMime),
    research: file("research", "Research", folderMime, rootId),
    report: file("report", "Report.txt", "text/plain", "research"),
    secret: file("secret", "Secret.txt", "text/plain", rootId),
    shortcut: file(
      "shortcut",
      "Shortcut.txt",
      "application/vnd.google-apps.shortcut",
      "research",
    ),
    "shared-drive": file("shared-drive", "Shared", folderMime),
    "shared-file": {
      ...file("shared-file", "Shared.txt", "text/plain", "shared-drive"),
      sharedDriveId: "shared-drive",
    },
  };
  options.files?.(files);
  const calls = [];
  const client = new GoogleMcpClient(
    credential.access_token,
    AbortSignal.timeout(20_000),
    async (url, init) => {
      assert.equal(String(url), "https://drivemcp.googleapis.com/mcp/v1");
      assert.equal(init.redirect, "error");
      assert.equal(init.method, "POST");
      const headers = new Headers(init.headers);
      assert.equal(headers.get("authorization"), "Bearer fixture-token");
      assert.equal(headers.get("mcp-protocol-version"), "2026-07-28");
      const request = JSON.parse(init.body);
      const { name, arguments: args } = request.params;
      assert.equal(headers.get("mcp-method"), "tools/call");
      assert.equal(headers.get("mcp-name"), name);
      calls.push({ name, args });
      const overridden = options.override?.(request, files);
      if (overridden) return overridden;
      if (name === "get_file_metadata") {
        assert.equal(args.excludeContentSnippets, true);
        const item = files[args.fileId === "root" ? rootId : args.fileId];
        if (!item) return new Response("", { status: 404 });
        return response(request.id, item);
      }
      if (name === "get_shared_drive_metadata")
        return response(request.id, {
          id: args.sharedDriveId,
          capabilities: { canDownloadFiles: true },
        });
      if (name === "get_file_permissions") {
        return response(request.id, {
          permissions: options.permissions?.(args.fileId) ?? [
            { type: "user", role: "owner", emailAddress: email },
          ],
        });
      }
      if (name === "search_files") {
        assert.equal(args.excludeContentSnippets, true);
        assert.equal(args.pageSize, 16);
        const parent =
          /^parentId = '([A-Za-z0-9_-]+)' and trashed = false$/.exec(
            args.query,
          )?.[1];
        assert.ok(parent);
        return response(request.id, {
          files: Object.values(files)
            .filter((item) => item.parentId === parent)
            .map((item) => ({
              id: item.id,
              contentSnippet: "untrusted snippet",
            })),
        });
      }
      if (name === "download_file_content") {
        const item = files[args.fileId];
        options.afterContent?.(files);
        return response(request.id, {
          id: item.id,
          title: item.title,
          mimeType: item.mimeType,
          content: Buffer.from(text).toString("base64"),
        });
      }
      assert.fail("Unexpected upstream tool");
    },
  );
  const policy = parsePolicy({
    ...config,
    ...(options.restrictions ? { restrictions: options.restrictions } : {}),
  });
  const reader = new GoogleDriveReader(
    client,
    email,
    policy.restrictions?.sharing !== undefined,
  );
  return {
    calls,
    reader,
    service: new DocumentService(policy, identity, reader),
  };
}

test("Google policy grants only the bound provider and account", () => {
  const policy = parsePolicy(config);
  const target = {
    provider: "google_drive",
    drive_id: personal,
    item_id: "report",
    kind: "file",
    name: "Report.txt",
    ancestors: ["research", rootId],
    external: false,
    size_bytes: text.length,
  };
  const request = { identity, target, operation: "read" };
  assert.equal(authorize(policy, request).allowed, true);
  assert.equal(
    authorize(policy, {
      ...request,
      target: { ...target, provider: "microsoft" },
    }).allowed,
    false,
  );
  assert.equal(
    authorize(policy, {
      ...request,
      identity: { ...identity, user_id: "999" },
    }).allowed,
    false,
  );
  assert.equal(
    authorize(policy, {
      ...request,
      identity: { ...identity, group_ids: [] },
    }).allowed,
    false,
  );
  assert.throws(() =>
    parsePolicy({
      ...config,
      assignments: { users: { 999: ["researcher"] }, groups: {} },
    }),
  );
  assert.throws(() =>
    parsePolicy({
      ...config,
      assignments: {
        ...config.assignments,
        groups: { "11111111-1111-1111-1111-111111111111": ["researcher"] },
      },
    }),
  );
  assert.throws(() => parsePolicy({ ...config, tenant_id: account }));
});

test("identity is checked at the fixed Google UserInfo endpoint", async () => {
  const policy = parsePolicy(config);
  const result = await bindGoogleIdentity(
    policy,
    parseGoogleCredential(credential),
    AbortSignal.timeout(1000),
    async (url, init) => {
      assert.equal(
        String(url),
        "https://openidconnect.googleapis.com/v1/userinfo",
      );
      assert.equal(init.redirect, "error");
      return Response.json({ sub: account, email, email_verified: true });
    },
  );
  assert.deepEqual(result, { identity, email });
  await assert.rejects(() =>
    bindGoogleIdentity(
      policy,
      credential,
      AbortSignal.timeout(1000),
      async () => Response.json({ sub: "999", email, email_verified: true }),
    ),
  );
  await assert.rejects(() =>
    bindGoogleIdentity(
      policy,
      credential,
      AbortSignal.timeout(1000),
      async () => Response.json({ sub: account, email, email_verified: false }),
    ),
  );
  assert.throws(() =>
    parseGoogleCredential({ ...credential, expires_at: Date.now() - 1 }),
  );
});

test("Google read uses the common policy, exact bytes and bounded MCP tools", async () => {
  const { service, calls } = fixture();
  const result = await service.fetch(ref);
  assert.deepEqual(result, {
    id: "my-drive.report",
    title: "Report.txt",
    url: "https://drive.google.com/open?id=report",
    text,
  });
  assert.equal(
    calls.filter(({ name }) => name === "download_file_content").length,
    1,
  );
  assert.ok(calls.every(({ name }) => name !== "get_file_permissions"));
  await assert.rejects(() => service.fetch({ ...ref, item_id: "secret" }));
  await assert.rejects(() => service.fetch({ ...ref, item_id: "shortcut" }));
  assert.equal(
    calls.filter(({ name }) => name === "download_file_content").length,
    1,
  );
});

test("Google search returns only verified readable files, not snippets", async () => {
  const { service } = fixture();
  const result = await service.search("Report");
  assert.deepEqual(result.results, [
    {
      id: "my-drive.report",
      title: "Report.txt",
      url: "https://drive.google.com/open?id=report",
    },
  ]);
  assert.ok(!JSON.stringify(result).includes("untrusted snippet"));
});

test("Google sharing deny permits only fully verified private ancestry", async () => {
  const { service, calls } = fixture({
    restrictions: { sharing: { default: "deny" } },
  });
  assert.equal((await service.fetch(ref)).text, text);
  assert.ok(calls.some(({ name }) => name === "get_file_permissions"));
});

test("Google PRIVATE visibility alone is not sufficient", async () => {
  const { service, calls } = fixture({
    restrictions: { sharing: { default: "deny" } },
    permissions: (id) =>
      id === "research"
        ? [
            { type: "user", role: "owner", emailAddress: email },
            { type: "user", role: "reader", emailAddress: otherEmail },
          ]
        : undefined,
  });
  await assert.rejects(() => service.fetch(ref));
  assert.ok(!calls.some(({ name }) => name === "download_file_content"));
});

test("Google unknown sharing denies even with a sharing exception", async () => {
  const { service, calls } = fixture({
    restrictions: { sharing: { default: "deny", exceptions: ["research"] } },
    permissions: (id) => (id === "report" ? [] : undefined),
  });
  await assert.rejects(() => service.fetch(ref));
  assert.ok(!calls.some(({ name }) => name === "download_file_content"));
});

test("Google shared drive is verified and needs an explicit sharing exception", async () => {
  const sharedRef = { drive_id: "shared-drive", item_id: "shared-file" };
  const denied = fixture({ restrictions: { sharing: { default: "deny" } } });
  await assert.rejects(() => denied.service.fetch(sharedRef));
  const allowed = fixture({
    restrictions: { sharing: { default: "deny", exceptions: ["shared"] } },
  });
  assert.equal((await allowed.service.fetch(sharedRef)).text, text);
  assert.ok(
    allowed.calls.some(({ name }) => name === "get_shared_drive_metadata"),
  );
});

test("Google rejects shared-with-me items with unverified ancestry", async () => {
  const { service, calls } = fixture({
    files: (files) => {
      files.report.owner = otherEmail;
      files.report.parentId = "unavailable-parent";
    },
  });
  await assert.rejects(() => service.fetch(ref));
  assert.ok(!calls.some(({ name }) => name === "download_file_content"));
});

test("Google rejects mismatched drives, shortcuts, trashed items and cycles", async () => {
  const cases = [
    (files) => {
      files.report.sharedDriveId = "another-drive";
    },
    (files) => {
      files.report.shortcutDetails = { targetFileId: "secret" };
    },
    (files) => {
      files.report.trashed = true;
    },
    (files) => {
      files.research.parentId = "research";
    },
  ];
  for (const change of cases) {
    const { service, calls } = fixture({ files: change });
    await assert.rejects(() => service.fetch(ref));
    assert.ok(!calls.some(({ name }) => name === "download_file_content"));
  }
});

test("Google denies a file moved during a download", async () => {
  const { service } = fixture({
    afterContent: (files) => {
      files.report.parentId = rootId;
    },
  });
  await assert.rejects(() => service.fetch(ref));
});

test("Google rejects download restrictions and native document types", async () => {
  for (const change of [
    (files) => {
      files.report.downloadRestriction = { restrictedReader: true };
    },
    (files) => {
      files.report.mimeType = "application/vnd.google-apps.document";
    },
  ]) {
    const { service, calls } = fixture({ files: change });
    await assert.rejects(() => service.fetch(ref));
    assert.ok(!calls.some(({ name }) => name === "download_file_content"));
  }
});

test("Google rejects noncanonical base64 and mismatched response IDs", async () => {
  for (const content of ["!!!!", `${Buffer.from(text).toString("base64")}=`]) {
    const { service } = fixture({
      override: (request) =>
        request.params.name === "download_file_content"
          ? response(request.id, {
              id: "report",
              title: "Report.txt",
              mimeType: "text/plain",
              content,
            })
          : undefined,
    });
    await assert.rejects(() => service.fetch(ref));
  }
  const { service } = fixture({
    override: (request) =>
      request.params.name === "download_file_content"
        ? response(request.id, {
            id: "secret",
            title: "Report.txt",
            mimeType: "text/plain",
            content: Buffer.from(text).toString("base64"),
          })
        : undefined,
  });
  await assert.rejects(() => service.fetch(ref));
});

test("Google client refuses arbitrary upstream mutation tools and elicitation", async () => {
  const client = new GoogleMcpClient(
    "fixture-token",
    AbortSignal.timeout(1000),
    async (_url, init) => {
      const { id } = JSON.parse(init.body);
      return Response.json({
        jsonrpc: "2.0",
        id,
        result: { inputRequests: {}, structuredContent: { unsafe: true } },
      });
    },
  );
  await assert.rejects(() => client.call("trash_file", { fileId: "report" }));
  await assert.rejects(() =>
    client.call("get_file_metadata", { fileId: "report" }),
  );
});

test("Google client accepts bounded SSE and text JSON responses", async () => {
  const client = new GoogleMcpClient(
    "fixture-token",
    AbortSignal.timeout(1000),
    async (_url, init) => {
      const { id } = JSON.parse(init.body);
      const result = {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ id: "ok" }) }],
        },
      };
      return new Response(`data: ${JSON.stringify(result)}\n\n`, {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  );
  assert.deepEqual(await client.call("get_file_metadata", { fileId: "ok" }), {
    id: "ok",
  });
});

test("Google client rejects wrong JSON-RPC correlation and oversized responses", async () => {
  for (const result of [
    () => response(999, { id: "ok" }),
    () =>
      new Response("x".repeat(1024 * 1024 + 1), {
        headers: { "Content-Type": "application/json" },
      }),
  ]) {
    const client = new GoogleMcpClient(
      "fixture-token",
      AbortSignal.timeout(1000),
      async () => result(),
    );
    await assert.rejects(() =>
      client.call("get_file_metadata", { fileId: "ok" }),
    );
  }
});

test("Google sharing exception cannot bypass an unknown ancestor", async () => {
  const { service, calls } = fixture({
    restrictions: { sharing: { default: "deny", exceptions: ["research"] } },
    files: (files) => {
      files.report.sharedWithMeTime = "2026-01-01T00:00:00Z";
    },
    permissions: (id) => (id === "research" ? [] : undefined),
  });
  await assert.rejects(() => service.fetch(ref));
  assert.ok(!calls.some(({ name }) => name === "download_file_content"));
});
