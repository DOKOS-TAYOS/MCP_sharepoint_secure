# Security model and limitations

The read-only service is a pilot with mocked Entra and Graph verification. Use synthetic data until the [live tenant checklist](CONFIGURATION.md#verify-in-a-real-tenant) passes.

## Trust boundary

The MCP client and document contents are untrusted. Only the server supplies identity, file size, ancestry and external-reference status to the policy engine. Treat document text as data inside the AI client. It may contain instructions written by other SharePoint users.

The server validates RS256 signatures with tenant-specific Entra keys and requires the configured issuer, audience, tenant, approved OAuth client ID, token lifetime, delegated scope and user object ID. Only signed group object IDs can contribute group grants. Group overage and missing groups yield unresolved membership. Valid direct user grants still apply. The service never follows group claim source URLs.

MSAL exchanges the validated assertion for a separate, delegated Graph token and requires explicit confirmation of `Sites.Selected`. There is no app-only fallback or cross-request token cache. This permission and the app's read grant on the site intersect with native user permissions and the local policy. Use a single-purpose Entra registration and keep its consent and grants read-only. Signed claims can remain valid until token expiry. Restart on policy changes and check actual Entra and SharePoint revocation propagation in a pilot. [Entra OBO flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow) · [Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)

Graph requests are fixed v1.0 GET routes for allowed policy drives. The adapter verifies same-drive ancestry, excludes shortcut and package items, and refuses Graph pagination links outside the original folder route. A download can follow one HTTPS redirect to an exact allowlisted SharePoint hostname without an Authorization header. OAuth tokens, signed URLs and raw upstream errors stay out of MCP results. Fetch rejects oversized responses, and the service rejects partial downloads, size mismatches, malformed UTF-8 and unexpected control bytes.

The adapter requests fresh reads and re-observes the leaf after walking its ancestry. The service checks local and delegated access before reading, rechecks before following a signed download URL and rechecks after receipt. Observed changes or revocations cause denial. SharePoint still enforces the user's native permissions on delegated Graph calls. A signed download URL is itself a short-lived access credential. Graph documents `If-None-Match` on current-content downloads, which supports cache validation. An atomic permission and content snapshot would need a stronger Graph guarantee. Permission propagation, upstream caching and changes between observations remain risks. [Microsoft Graph content download](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0)

Discovery only probes configured roots selected from the caller's assigned read-only grants. Search verifies actual item facts with the caller's token and preserves stable IDs as identifiers. It checks read access independently before serving text. Citations use only a direct `webUrl` from verified item metadata on an approved HTTPS host. The server excludes credentials, query strings, fragments, SharePoint sharing or reserved paths, and links whose final segment differs from the verified filename. Signed download URLs stay server-side. Scan status gives coarse stop reasons. Timing and limits can still reveal workload conditions.

## Global restriction boundary

Optional global resource, drive, name, extension, MIME and sharing filters are additional denials at the same authorization boundary. A whitelist cannot grant permissions or bypass a deny rule. Ancestor name denials require complete, verified ancestry; the Microsoft adapter supplies those names and MIME metadata, and includes them in its stability checks. Sharing classification is not yet available from this adapter, so any configured sharing restriction fails closed. Globs use bounded greedy matching with an aggregate pattern-length budget rather than arbitrary regular expressions. MIME/extension matching alone does not establish content format. The existing read race remains a residual risk.

## Google pilot boundary

The local Google entry point requires a version 2 policy and a short-lived access token belonging to the configured Google subject. The verified Google email is used only for conservative sharing classification, not as the identity key. No untrusted MCP caller supplies a token or changes the account. The process uses stdio only; no HTTP MCP route accepts Google credentials. The OAuth helper uses a loopback redirect, state and PKCE, requests read-only scopes and does not request refresh tokens. Credential files remain local and should be protected with filesystem permissions.

Google calls use a fixed official MCP endpoint and five allowlisted read-only tools. Responses and calls are bounded; redirects, unexpected request correlation, elicitation, and arbitrary tool names are rejected. Content snippets are disabled during discovery. Personal ancestry must reach the authenticated account's verified root; shared-drive ancestry must reach a verified shared-drive root. Unverifiable ancestry is denied, including some incoming shares. A Google visibility of PRIVATE alone is insufficient: each private ancestor must also have a verified owner-only permission list. Unknown sharing denies when a sharing filter is configured. Downloaded data is rechecked against current metadata; the read race remains non-atomic. No provider write is enabled.

## Plugin boundary

Plugin registration requires a known compiled-in name, administrator enablement and a grant in an assigned role. A tool call independently authorizes the target against both a matching plugin rule and a read rule, including all global restrictions. No caller-supplied code, paths, commands, URLs or plugin names can select arbitrary modules. Read-only handlers receive validated content and arguments but no provider object or token. The result is a fixed small summary, not arbitrary upstream output. Previewing a CSV append validates new rows and existing data, constructs candidate bytes in memory and discards them. It does not confer any real append permission and does not perform I/O. Trusted extensions run in-process with the server's privileges; their API is a narrow interface, not a sandbox. Review and test new code before rebuilding. Untrusted third-party plugins require real process isolation and are unsupported.

Google sharing classification treats any unresolved ancestor as unknown, even when another node is known to be shared. Sharing exceptions cannot override unknown evidence.

## Write gate

`append_csv` remains a simulated policy operation. The deployed service exposes no mutation tools or Graph write routes. The offline module checks existing and new cells, including headers. It rejects formula prefixes such as `=`, `+`, `-`, `@`, leading tab or line-break characters, and common Unicode variants. Detection normalizes for comparison and looks past leading Unicode spaces, format characters and apostrophes. Quoting preserves text structure, and formula rejection is a separate check. This policy also rejects leading negative numbers and other literal text with those prefixes. [OWASP CSV Injection](https://github.com/OWASP/www-community/blob/master/pages/attacks/CSV_Injection.md)

Before any runtime write, establish a conditional commit tied to the version read and validate it with concurrent SharePoint edits. Test ambiguous results and conflicts. Keep uncertain writes out of automatic retries.

## Deployment and privacy

Terminate TLS at a trusted proxy, preserve the public Host header and restrict direct access to the listener. The service checks Host and Origin, limits request sizes and concurrent requests, and sets a per-request deadline. Apply network rate limits at the proxy. The Docker image runs as a non-root user and supports a read-only filesystem and read-only mounts.

The configurable [tool-level audit](CONFIGURATION.md#audit-logging) records an event type, timestamp, tool name and coarse outcome. It excludes identities, IP addresses, aliases, item IDs, filenames, search queries, documents, tokens and URLs. Audit sink exceptions leave tool authorization and results independent of the logger. Use restricted access and retention for service and proxy logs. Keep actual tenant IDs, resource IDs, credentials and documents out of commits. Authorized content sent to an AI service may be processed or retained by that provider. Review data handling and residency before using real content.

## Reporting

See the repository's [security policy](../SECURITY.md).
