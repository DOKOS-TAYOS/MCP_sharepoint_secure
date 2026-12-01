# Google Drive local pilot

This is an experimental, single-account **stdio** MCP service. It uses Google's official Drive MCP endpoint, not the Drive REST API. The existing Microsoft HTTP service and its version 1 policies remain separate. Use synthetic data until the live checklist passes. No writes, shared credential pool, remote Google HTTP listener, Google group authorization, or automatic refresh is implemented.

## Requirements

- Node.js 22.16+ and the repository's locked dependencies.
- A Google Cloud project with Google Drive MCP enabled and a Desktop app OAuth client marked **Use this client for an AI-powered agent**. Personal mode is an option for a single Google account. See [Google Drive MCP setup](https://developers.google.com/workspace/drive/api/guides/configure-mcp-server) and [Workspace MCP personal setup](https://developers.google.com/workspace/guides/configure-mcp-servers).
- A local account that can access the synthetic files. An administrator must approve any organizational OAuth restrictions. Keep the Desktop client JSON and generated credential outside the repository, with restricted filesystem permissions (including Windows ACLs).

## 1. Build and authorize

```sh
npm ci
npm run build
node dist/google-login.js /private/client.json /private/google-token.json
```

Replace paths with your own absolute paths. On Windows, quote paths containing spaces. Open the printed Google authorization URL in your local browser and confirm the intended account and read-only scope. The helper uses a temporary listener bound to 127.0.0.1, authorization code with state and PKCE, and requests only identity/email and drive.readonly scopes. It verifies the returned account using Google UserInfo, queries the My Drive root through the official MCP, and prints its canonical ID and the Google account subject. The token is stored in a new local file; no existing file is overwritten. It expires in at most one hour, and no refresh token is stored. To renew it, stop the pilot, remove or replace the old file deliberately and run login again. Do not copy tokens or OAuth secrets into an AI conversation.

If Google rejects the readonly scope or root lookup, stop and investigate the actual service response locally. Do not add a write scope or fall back to a REST data endpoint to make the pilot work. The upstream transport implements the documented [stateless MCP protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) with JSON and bounded SSE; live compatibility is not yet established.

## 2. Configure allowed resources

Copy [policy.google.example.yaml](../config/policy.google.example.yaml) to a private file and replace the fictional account and file/folder/drive IDs. Alternatively generate an empty policy:

```sh
npm run guard -- init-google 123456789012345678901 /private/policy.json
```

Use the Google subject printed by login, not an email address. Under assignments.users the same subject must be assigned explicitly to a role. Google group membership is not verified, so groups must be empty.

- For items within the authenticated user's My Drive hierarchy use drive_id: my-drive and a canonical item ID. Folder IDs can be obtained from a Drive folder URL; the root ID is printed by login. Never use the alias root as an item ID in the policy.
- For a shared drive use its actual ID as drive_id; the top folder uses the same item_id. Mark the resource as a folder with recursive: true if you intend to cover all descendants. The adapter verifies the shared drive with get_shared_drive_metadata and verifies each item's ancestry.
- Set restrictions.sharing.default to deny to exclude shared resources unless an explicit resource alias is in exceptions. A known private resource requires owner-only permissions and private visibility on every ancestor; a shared drive or a known shared ancestor classifies the item as shared only when the rest of the chain is also classified. If sharing is unknown and a sharing rule is configured, access is denied even when an exception exists. With default: allow, exceptions instead blacklist known shared resources.
- Shared-with-me files or folders outside the user's verified My Drive/shared-drive hierarchy are denied when complete ancestry cannot be established. This is deliberately stricter than native Drive sharing. No shortcut dereferencing or project traversal is implemented.
- Global filters in [CONFIGURATION.md](CONFIGURATION.md#global-restrictions-optional) apply to all roles. Use explicit denies for entire subtrees and filename globs for secrets. All permits are intersections with provider access. Native Docs, Sheets and binary document content are not read in this pilot; only small UTF-8 TXT/CSV files with supported MIME and known byte size are read.

Validate the policy, then run a redacted diagnostic (no file contents, names or IDs are printed):

```sh
npm run guard -- validate /private/policy.yaml
node dist/google-local.js /private/policy.yaml /private/google-token.json --check
```

The diagnostic verifies the account and reports the number of authorized roots and whether the scan is complete. It does not certify every resource's access.

## 3. Connect a local MCP client

Configure a local stdio-capable client to launch the following command and pass absolute paths:

```sh
node /path/to/repository/dist/google-local.js /private/policy.yaml /private/google-token.json
```

Example client configuration (the exact configuration location depends on the client):

```json
{
  "mcpServers": {
    "google-document-guard": {
      "command": "node",
      "args": [
        "/path/to/repository/dist/google-local.js",
        "/private/policy.yaml",
        "/private/google-token.json"
      ]
    }
  }
}
```

The server exposes list_resource_roots, list_files, search_files, get_metadata, read_file, search and fetch, plus explicitly authorized [read-only plugins](PLUGINS.md). It does not expose the upstream tools directly. Stdout is reserved for MCP; minimal audit events go to stderr. AUDIT_MODE may be all, problems or off. Only an OS-trusted local process should launch this service; do not expose its stdio or credential through an unauthenticated bridge.

ChatGPT and other remote clients require a separate downstream OAuth flow binding each user to their own upstream Google grant. This is not implemented. Do not send a Google access token to a remote AI client as a substitute.

## 4. Live checklist

Use only synthetic data and a personal-mode OAuth client if permitted. Create a test folder and TXT/CSV files; make one file prohibited by a glob and one shared with a second account. Verify:

1. Login, root discovery, explicit user assignment, and local MCP tool discovery. The real metadata shape, root alias and permissions fields must match the documented schemas.
2. Authorized reads, filename search, metadata and listing; compare the exact text. Denied files must not appear or be fetchable by guessed ID. Test a file moved outside its allowed folder and an excluded ancestor.
3. Enable sharing deny, test private and explicitly shared resources, including unknown permissions and a shared folder ancestor. If a Workspace shared drive is available, test its root and cross-drive denial separately.
4. Remove the local grant, restart and verify denial. Revoke the Google OAuth consent and verify failures. Inspect logs for absence of tokens, URLs and document text.
5. Verify client-side data retention and provider terms before any real content. No writes are supported and no concurrency guarantee is claimed.

Record pass/fail results without secrets or document content. If no shared drive is available, mark that test pending. A real Microsoft tenant remains a separate outstanding validation.

## Maintenance

The common policy and read service live in src/policy.ts, src/config.ts, src/restrictions.ts, src/service.ts and src/tools.ts. Provider-specific files are src/google-mcp.ts (fixed transport and tool allowlist), src/google-drive.ts (metadata and ancestry), src/google-auth.ts (account binding), src/google-login.ts (local OAuth), and src/google-local.ts (entry point). All runtime credentials are out of scope for tests. The mocked tests in tests/google.test.mjs exercise the documented schemas and authorization boundaries.

Official tool references: [metadata](https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/get_file_metadata), [permissions](https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/get_file_permissions), [search](https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/search_files), [download](https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/download_file_content), [shared drive](https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/get_shared_drive_metadata), and [desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app). The pilot fails closed on unsupported upstream responses.
