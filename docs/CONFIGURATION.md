# Configuration and administrator setup

The CLI and server accept a single UTF-8 YAML 1.2 or JSON document, up to 256 KiB. Duplicate keys, non-string mapping keys, explicit tags, anchors, aliases and merges are rejected. Quote identifiers that YAML could interpret as numbers or booleans. Keep real policies outside the repository or in ignored `config/*.local.*` files. The examples use fictional identifiers.

`parsePolicy` in `src/config.ts` validates parsed data, rejects unknown keys, invalid references, unsupported operations and incompatible constraints, and produces an immutable policy. It is the current canonical schema; do not maintain a separate hand-written schema with different rules.

## Policy fields

| Field                                     | Meaning                                                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `version`, `default`                      | Must be `1` and `deny`.                                                                                                  |
| `tenant_id`                               | Lowercase Entra tenant UUID.                                                                                             |
| `resources`                               | Mapping of administrator-defined aliases to drive ID, item ID, kind (`file` or `folder`), and optional `recursive` flag. |
| `roles`                                   | Mapping of aliases to nonempty `allow` rule lists.                                                                       |
| `assignments.users`, `assignments.groups` | Mapping of lowercase Entra object UUIDs to nonempty lists of existing roles.                                             |

A resource is identified by the `(drive_id, item_id)` pair, not by a client-provided path. A file cannot be recursive. A folder defaults to nonrecursive (only that folder itself). With `recursive: true`, an item in the same drive is eligible only if its current verified ancestor IDs include the configured folder. A grant to an exact item ID follows that item within the same drive; administrators must decide whether that behavior is appropriate before deployment. Aliases use lowercase letters, digits, underscores and hyphens and start with a letter. Graph IDs use a conservative URL-safe alphabet in this initial version; verify it against actual identifiers before integration.

## Rule fields

| Field                           | Meaning                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `resource`                      | Existing resource alias.                                                                                                                      |
| `operations`                    | Nonempty list: `list`, `search`, `get_metadata`, `read`, `append_csv`. No operation implies another.                                          |
| `extensions`                    | Optional lowercase suffix allowlist for file metadata/list/search; mandatory for content operations. Folder names are not extension-filtered. |
| `constraints.max_file_bytes`    | Mandatory for `read` and `append_csv`; 1 to 10 MiB. Applies to current file size, not yet the final append size.                              |
| `constraints.max_rows_per_call` | Mandatory for `append_csv`; 1 to 1000.                                                                                                        |
| `constraints.columns`           | Mandatory for `append_csv`; nonempty unique ordered column names.                                                                             |

An append rule must target an exact file and have `extensions: ["csv"]`. The policy core checks the actual row count and returns the rule's column/size constraints for a future CSV implementation. It does not validate the CSV bytes or authorize any actual write. File names are checked against the last suffix case-insensitively; this does not prove file format.

Roles are additive. Each operation must satisfy one complete rule; constraints are never combined across rules. Matching roles are evaluated in sorted alias order and rules in configuration order. The first matching rule supplies downstream constraints; if later content validation fails, the operation must fail rather than relax constraints automatically. Omitting an identity assignment grants nothing. Unresolved group membership (`null`) contributes no group grants but preserves valid direct user assignments. Invalid group facts invalidate the identity.

## Administrator workflow

1. Run `guard init` to create an empty configuration, or copy the example to a private file.
2. Add resource aliases, roles and Entra object IDs. Obtain stable Graph IDs with your separate administrator identity.
3. Run `guard validate` after every edit.
4. Test intended grants and denials with `guard explain`; the sample request contains hypothetical trusted facts.
5. Run `guard permissions` with a hypothetical identity to review configured grants. Neither command proves actual access to SharePoint.

Tool calls use `drive_id` and `item_id`. `search_files` also accepts a nonempty `query` of up to 100 characters. `list_files` and `search_files` return the IDs, kind and name of up to 20 authorized items from a limited scan. An empty result can mean there were no authorized matches in the scanned part of the tree. `get_metadata` also returns size when available. `read_file` returns UTF-8 text, up to 256 KiB or the rule limit, whichever is smaller.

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

1. Connect the intended MCP client with its approved app ID and the MCP scope. Verify discovery, the four tool names and independent grants. Client-specific search and fetch conventions and automatic registration are outside this pilot. Use the documented tool arguments with a client that supports manually configured Entra OAuth or a pre-acquired bearer.
2. Give the first user local and native grants. Verify listing across multiple Graph pages, scoped filename search, metadata and reading TXT/CSV. Verify Graph IDs, parent and root facets, version tags, selected-scope confirmation and actual download hosts against the service assumptions.
3. Give the second user the same local grants without native access. Verify all four tools deny or omit their inaccessible items. Verify no results or direct access for an ungranted library even when the user has native access there. Test external references and move a synthetic file out of scope before access and during download.
4. Remove a local assignment and restart. Test again after removing the site's Selected permission and after revoking the user's native access. Record observed Entra and Graph propagation times. Save pass/fail evidence with fictional IDs and without tokens, signed URLs or document bodies.

For rollback, remove the endpoint from the proxy and run `docker stop sharepoint-mcp`. Remove the Selected site grant by its saved ID, revoke app consent or disable the app as appropriate, and rotate any exposed secret. To deploy a policy change, validate it first, replace the mounted file, then recreate the container so it mounts the intended file. For a service rollback, recreate from your previous known image tag and policy.
