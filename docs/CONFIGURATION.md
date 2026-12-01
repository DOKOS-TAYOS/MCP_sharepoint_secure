# Configuration and administrator setup

The CLI and server accept a single UTF-8 YAML 1.2 or JSON document, up to 256 KiB. Duplicate keys, non-string mapping keys, explicit tags, anchors, aliases and merges are rejected. Quote identifiers that YAML could interpret as numbers or booleans. Keep real policies outside the repository or in ignored `config/*.local.*` files. The examples use fictional identifiers.

`parsePolicy` in `src/config.ts` validates parsed data, rejects unknown keys, invalid references, unsupported operations and incompatible constraints, and produces an immutable policy. It is the current canonical schema; do not maintain a separate hand-written schema with different rules.

Version 1 remains the Microsoft policy. The local Google pilot uses a [version 2 Google account policy](GOOGLE_DRIVE.md) with the same restrictions and role semantics but a separate identity namespace. Use the provider-specific entry point.

## Policy fields

| Field                                     | Meaning                                                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `version`, `default`                      | Must be `1` and `deny`.                                                                                                  |
| `tenant_id`                               | Lowercase Entra tenant UUID.                                                                                             |
| `resources`                               | Mapping of administrator-defined aliases to drive ID, item ID, kind (`file` or `folder`), and optional `recursive` flag. |
| `roles`                                   | Mapping of aliases to nonempty `allow` rule lists.                                                                       |
| `assignments.users`, `assignments.groups` | Mapping of lowercase Entra object UUIDs to nonempty lists of existing roles.                                             |

A resource is identified by the `(drive_id, item_id)` pair, not by a client-provided path. A file cannot be recursive. A folder defaults to nonrecursive (only that folder itself). With `recursive: true`, an item in the same drive is eligible only if its current verified ancestor IDs include the configured folder. A grant to an exact item ID follows that item within the same drive; administrators must decide whether that behavior is appropriate before deployment. Aliases use lowercase letters, digits, underscores and hyphens and start with a letter. Graph IDs use a conservative URL-safe alphabet in this initial version; verify it against actual identifiers before integration.

Optional `plugins` enables explicitly named installed operations. See [custom operations](PLUGINS.md) for per-role grants and examples.

## Rule fields

| Field                           | Meaning                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `resource`                      | Existing resource alias.                                                                                                                      |
| `operations`                    | Nonempty list of core operations or installed plugin names. No grant implies another.                                          |
| `extensions`                    | Optional lowercase suffix allowlist for file metadata/list/search; mandatory for content operations. Folder names are not extension-filtered. |
| `constraints.max_file_bytes`    | Mandatory for content operations, including plugins. Range is 1 byte to 10 MiB; runtime reads and plugin processing are also capped at 256 KiB.     |
| `constraints.max_rows_per_call` | Mandatory for `append_csv` and `preview_append_csv`; 1 to 1000.                                                                                                        |
| `constraints.columns`           | Mandatory for CSV append, preview and validation; nonempty unique ordered column names.                                                                             |

An append rule must target an exact file and have `extensions: ["csv"]`. The policy core checks the row count supplied by trusted server code and returns the rule's column and size constraints. The separate offline module validates CSV bytes and rows. SharePoint writes are disabled. The last filename suffix is checked case-insensitively, and content validation is a separate step.

Roles are additive. Each operation must satisfy one complete rule; constraints are never combined across rules. Matching roles are evaluated in sorted alias order and rules in configuration order. The first matching rule supplies downstream constraints; if later content validation fails, the operation must fail rather than relax constraints automatically. Omitting an identity assignment grants nothing. Unresolved group membership (`null`) contributes no group grants but preserves valid direct user assignments. Invalid group facts invalidate the identity.

## Administrator diagnostics

After building, use `npm run guard -- doctor POLICY` to validate configuration and report provider, resource/role counts, enabled plugins, disabled writes and known setup limitations without printing account or resource identifiers. Use `npm run guard -- plugins POLICY` to list installed plugins, whether enabled and the number of configured grants. Both commands are offline, not live permission checks. `permissions` reports the configured grants and enabled plugins for a simulated identity. For a live Google diagnostic use the separate [local pilot check](GOOGLE_DRIVE.md#2-configure-allowed-resources).

## Global restrictions (optional)

See the complete fictional [restricted policy example](../config/policy.restricted.example.yaml).

Existing version 1 policies remain valid without changes. Add a `restrictions` section to further constrain all roles and operations:

```yaml
restrictions:
  resources:
    deny: [private_archive]
  drives:
    allow: ["b!approved-library"]
  names:
    deny: ["Credentials"]
    deny_glob: ["*password*", "*.pem"]
  extensions:
    allow: [txt, csv]
    deny: [exe, pem]
  mime_types:
    deny: [application/x-msdownload]
```

All examples use fictional IDs. `private_archive` must be a defined resource alias (set `recursive: true` to exclude its entire subtree). No global allow filter grants access by itself; a complete role rule and native provider access are still required. Deny takes priority, and different filter categories are intersected.

- `resources`: allow/deny lists of configured resource aliases, using their exact or recursive scope. A denied subtree remains denied even with another role or overlapping grant.
- `drives`: allow/deny lists of exact drive/library IDs.
- `names`: exact `allow`/`deny` and `allow_glob`/`deny_glob`. Name matching uses Unicode NFKC and lowercase. Only `*` (zero or more characters) and `?` (one Unicode code point) are special in globs. Exact and glob lists are alternatives within an allow or deny category. Denies apply to the item and all verified ancestor names. Allows apply to the item itself, including folders; include traversal folder names if using a name whitelist. Prefer resource whitelists for complete subtrees. Raw regex is deliberately rejected until a bounded engine is integrated.
- `extensions`: exact lowercase suffix allow/deny, applied to files only. A file without an extension does not satisfy an extension allowlist.
- `mime_types`: exact lowercase MIME allow/deny, applied to files only. Unknown or invalid MIME metadata denies access when this filter is present. Extension and MIME allowlists are conjunctive.
- `sharing`: `default: deny` with optional `exceptions` allows only explicitly scoped shared resources; `default: allow` with exceptions denies those shared resources. Private resources still require ordinary grants. Sharing facts must cover the resource and its ancestry; unknown facts deny even with an exception. **The current Microsoft adapter does not establish sharing status.** Do not enable this restriction on a live Microsoft deployment unless intentional deny-all behavior is desired. The Google adapter establishes sharing status from verified provider evidence as described in [Google Drive setup](GOOGLE_DRIVE.md).

Each filter list accepts 1–64 unique values, names/globs at most 255 characters, and all glob patterns together at most 2048 normalized characters. Omit unused lists; empty lists and unknown keys are rejected. The local `explain` simulator accepts `target.ancestor_names` (aligned with `ancestors`), `target.mime_type`, and `target.sharing` as hypothetical trusted facts. The service derives actual facts from its provider, never from MCP caller arguments. `permissions` reports global restrictions alongside configured grants.

## Administrator workflow

1. Run `guard init` to create an empty configuration, or copy the example to a private file.
2. Add resource aliases, roles and Entra object IDs. Obtain stable Graph IDs with your separate administrator identity.
3. Run `guard validate` after every edit.
4. Test intended grants and denials with `guard explain`; the sample request contains hypothetical trusted facts.
5. Run `guard permissions` with a hypothetical identity to review configured grants. Neither command proves actual access to SharePoint.

## Use the read tools

| Tool                  | Arguments                                         | Result                                                                                                                                                                      |
| --------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_resource_roots` | `{}`                                              | Configured roots with a verified name, kind, alias, IDs and allowed operations on the root itself. A folder can have separate read grants on descendant files.              |
| `list_files`          | `{ "drive_id": "b!fixture", "item_id": "scope" }` | Authorized immediate children with names, kinds and IDs.                                                                                                                    |
| `search_files`        | The same IDs plus `"query": "report"`             | Authorized matching filenames in the folder tree.                                                                                                                           |
| `get_metadata`        | Drive and item IDs                                | Item name, kind, IDs and size when available.                                                                                                                               |
| `read_file`           | Drive and item IDs                                | UTF-8 TXT or CSV text up to 256 KiB or the policy limit, whichever is smaller.                                                                                              |
| `search`              | `{ "query": "report" }`                           | `{ "results": [{ "id": "b!fixture.file", "title": "Report.txt", "url": "" }] }` across configured search roots. Results must qualify for both search and read at scan time. |
| `fetch`               | `{ "id": "b!fixture.file" }`                      | `id`, `title`, `url` and the full `text`, subject to a fresh read authorization check.                                                                                      |

Queries are trimmed, limited to 100 characters and matched as case-insensitive filename substrings. The ChatGPT tools declare output schemas and send identical JSON in `structuredContent` and the text content block. Treat a document ID as an identifier, with no authority to read a document. The `url` is a validated direct SharePoint web URL when available. An empty URL leaves the result uncited. [OpenAI search and fetch contract](https://developers.openai.com/api/docs/mcp#create-an-mcp-server)

Root discovery and scoped listing or search include `complete` and `limits` in the result. The ChatGPT `search` puts those fields under `_meta["sharepointSecure/scan"]` to preserve the standard `{ "results": [...] }` payload. Some clients may hide tool metadata. Treat results from those clients as bounded samples, including empty results.

A scan returns up to 20 verified results, visits up to 64 candidates, and reads up to four pages per folder. One call can spend up to 240 Graph and download requests within a 20-second HTTP deadline. The server may stop early to save enough requests for rechecks. `result_limit`, `candidate_limit`, `page_limit` and `graph_budget` identify those stops. `source_changed` means a previously checked source could no longer be verified. `complete: true` means the observed eligible scan finished within these bounds. Native permissions, policy and concurrent changes still affect which items are visible. A narrower root or query can help when verification capacity or the result cap is the limiting factor. Graph errors and HTTP deadlines can fail the call. Pagination and retries are left to the server's bounded traversal policy, and no continuation tokens are exposed.

## Audit logging

Set `AUDIT_MODE=all` for all handled tool outcomes (the default), `AUDIT_MODE=problems` for partial and rejected tool calls, or `AUDIT_MODE=off` to disable these events. Set it in the server environment and restart. Each event is one JSON line on standard output with the UTC timestamp, tool name and outcome. `rejected` combines access denials and other tool failures. HTTP authentication failures and SDK input validation failures occur before this tool audit. Collect logs with restricted access and configure rotation and retention at the host or container logging layer.

## Deploy a pilot

### Register and grant access

1. Create a single-tenant **server** application registration in Entra ID. Set `api.requestedAccessTokenVersion` to `2` and the Application ID URI to `api://<server-app-id>`. Expose a delegated scope named `SharePoint.Read`. Create a server secret and store its value in your deployment secret store. [Expose an API in Entra ID](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-configure-app-expose-web-apis)
2. Register each approved MCP **client** in the same tenant using its supported redirect URI. Configure authorization code with PKCE and consent to `api://<server-app-id>/SharePoint.Read`. Configure the client with the tenant-specific v2 authorization server and this scope if it does not support discovery. The access token must target the server app. [Microsoft Entra authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
3. Add Microsoft Graph **delegated** `Sites.Selected` to the server registration and grant tenant admin consent. Using a separate privileged administrative identity, grant the server application `read` on each pilot site. Give the test users their own SharePoint read access as appropriate. The app grant and user grant are both required. [Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)
4. With that separate administrator, resolve the site and libraries using `GET /sites/{hostname}:/{relative-path}`, `GET /sites/{site-id}/drives` and `GET /drives/{drive-id}/root:/{item-path}`. Copy the returned drive and item IDs into the policy. Start with one test folder and explicit user assignments. If you use groups, configure Entra to include group object IDs in the **MCP access token** and plan for groups omitted due to overage. [Graph drive item lookup](https://learn.microsoft.com/en-us/graph/api/driveitem-get?view=graph-rest-1.0)

The site grant can be managed with Graph by the administrator. Save the returned permission ID with your deployment records so it can be revoked. [Grant site permission](https://learn.microsoft.com/en-us/graph/api/site-post-permissions?view=graph-rest-1.0) · [Revoke site permission](https://learn.microsoft.com/en-us/graph/api/site-delete-permission?view=graph-rest-1.0)

```http
POST https://graph.microsoft.com/v1.0/sites/{site-id}/permissions
Content-Type: application/json

{
  "roles": ["read"],
  "grantedToIdentities": [
    { "application": { "id": "<server-app-id>", "displayName": "SharePoint MCP Pilot" } }
  ]
}
```

### Run the service

Put these settings in `config/server.local.env` for Docker, substituting your actual app IDs, public host and SharePoint hostname. The Docker secret path refers to a file mounted inside the container.

```dotenv
POLICY_FILE=/run/sharepoint-policy.yaml
PUBLIC_MCP_URL=https://mcp.example.test/mcp
ENTRA_CLIENT_ID=22222222-2222-2222-2222-222222222222
ENTRA_ALLOWED_CLIENT_IDS=33333333-3333-3333-3333-333333333333
ENTRA_CLIENT_SECRET_FILE=/run/sharepoint-client-secret
SHAREPOINT_DOWNLOAD_HOSTS=tenant.sharepoint.com
AUDIT_MODE=all
```

Use comma-separated lowercase client IDs and exact commercial SharePoint hostnames for multiple entries. Supply one of `ENTRA_CLIENT_SECRET_FILE` or `ENTRA_CLIENT_SECRET`. The latter reads the secret from the environment. `PORT` defaults to 3000. `BIND_HOST` defaults to loopback when running `npm start` directly and all interfaces inside the Docker image.

Run the following single-line commands in PowerShell or a POSIX shell from the repository. Replace the example secret path with a private file readable by the container's `node` user (UID 1000 on Linux).

```sh
npm ci
npm run build
npm run guard -- validate config/policy.local.yaml
docker build --tag sharepoint-mcp:pilot .
docker run --detach --name sharepoint-mcp --read-only --cap-drop ALL --security-opt no-new-privileges --publish 127.0.0.1:3000:3000 --env-file config/server.local.env --mount "type=bind,source=$PWD/config/policy.local.yaml,target=/run/sharepoint-policy.yaml,readonly" --mount "type=bind,source=/absolute/private/entra-secret,target=/run/sharepoint-client-secret,readonly" sharepoint-mcp:pilot
```

For a direct Node launch, export the same settings using local filesystem paths and run `npm start`. Place an HTTPS reverse proxy in front of the listener. Route `/mcp` and `/.well-known/oauth-protected-resource/mcp` to port 3000 and preserve the public Host header. Restrict ingress to the proxy, set rate and body limits, and redact authorization headers, request bodies and query strings from proxy logs. Limit service egress to Entra, Graph and the approved SharePoint download hosts. Browser requests must have the service's own Origin. Remote MCP clients using native HTTP can omit Origin.

```sh
curl -i https://mcp.example.test/.well-known/oauth-protected-resource/mcp
curl -i -X POST https://mcp.example.test/mcp
docker logs sharepoint-mcp
```

Use `curl.exe` on Windows if `curl` resolves to a PowerShell alias. Expect HTTP 200 on discovery and HTTP 401 with a resource metadata challenge on an unauthenticated POST.

| Symptom                                             | Check                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Startup rejected                                    | Run `guard validate` and check the policy mount, secret file access and HTTPS public URL.                     |
| HTTP 403 before a tool runs                         | Preserve the configured Host at the reverse proxy and check the client's Origin.                              |
| HTTP 401 with an access token                       | Check the v2 token issuer, server app audience, allowed client ID, delegated scope and expiry.                |
| A tool reports that access is unavailable or denied | Check the configured operation, site grant, native permission, item IDs, download host and file type or size. |

### Verify in a real tenant

Live verification is pending. Use two users and two libraries with synthetic files before enabling real data.

1. Connect the intended MCP client with its approved app ID and the MCP scope. Verify OAuth, the seven read-only tools, and independent grants. In ChatGPT, check that `search` and `fetch` are accepted, concise keyword queries produce results, usable URLs become citations and capped scans are handled safely when metadata is hidden. OAuth registration and onboarding for the intended client remain part of the pilot.
2. Give the first user local and native grants. Verify root discovery, listing across multiple Graph pages, scoped filename search, metadata and reading TXT/CSV. Verify Graph IDs, parent and root facets, version tags, selected-scope confirmation, citation URLs and actual download hosts against the service assumptions.
3. Give the second user the same local grants without native access. Verify the tools deny direct access or omit inaccessible items. Verify that native access to an ungranted library is insufficient. Test external references and move a synthetic file out of scope before access, while Graph prepares the redirect and during download.
4. Remove a local assignment and restart. Test again after removing the site's Selected permission and after revoking the user's native access. Record observed Entra and Graph propagation times. Save pass/fail evidence with fictional IDs and without tokens, signed URLs or document bodies.

For rollback, remove the endpoint from the proxy and run `docker stop sharepoint-mcp`. Remove the Selected site grant by its saved ID, revoke app consent or disable the app as appropriate, and rotate any exposed secret. To deploy a policy change, validate it first, replace the mounted file, then recreate the container so it mounts the intended file. For a service rollback, recreate from your previous known image tag and policy.
