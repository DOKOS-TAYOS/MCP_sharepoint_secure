# Security model and limitations

The read-only service is a pilot with mocked Entra and Graph verification. Use synthetic data until the [live tenant checklist](CONFIGURATION.md#verify-in-a-real-tenant) passes.

## Trust boundary

The MCP client and document contents are untrusted. Only the server supplies identity, file size, ancestry and external-reference status to the policy engine. Treat document text as data inside the AI client. It may contain instructions written by other SharePoint users.

The server validates RS256 signatures with tenant-specific Entra keys and requires the configured issuer, audience, tenant, approved OAuth client ID, token lifetime, delegated scope and user object ID. Only signed group object IDs can contribute group grants. Group overage and missing groups yield unresolved membership. Valid direct user grants still apply. The service never follows group claim source URLs.

MSAL exchanges the validated assertion for a separate, delegated Graph token and requires explicit confirmation of `Sites.Selected`. There is no app-only fallback or cross-request token cache. This permission and the app's read grant on the site intersect with native user permissions and the local policy. Use a single-purpose Entra registration and keep its consent and grants read-only. Signed claims can remain valid until token expiry. Restart on policy changes and check actual Entra and SharePoint revocation propagation in a pilot. [Entra OBO flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow) · [Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)

Graph requests are fixed v1.0 GET routes for allowed policy drives. The adapter verifies same-drive ancestry, excludes shortcut and package items, and refuses Graph pagination links outside the original folder route. A download can follow one HTTPS redirect to an exact allowlisted SharePoint hostname without an Authorization header. OAuth tokens, signed URLs and raw upstream errors stay out of MCP results. Fetch rejects oversized responses, and the service rejects partial downloads, size mismatches, malformed UTF-8 and unexpected control bytes.

The service checks policy and compares the item version and ancestry before and after a download. It discards bytes when it observes a change. Graph's current-content endpoint and separate metadata requests do not provide an atomic permission and content snapshot. A move out and back between observations and changes hidden by caching are residual risks. Discovery can omit results because of scan limits, concurrent changes or native permissions. Error and timing differences can still indicate upstream or workload conditions.

## Write gate

`append_csv` remains a simulated policy operation. The deployed service exposes no mutation tools or Graph write routes. Before enabling append, use a maintained CSV parser/serializer, validate the existing file and new rows, reject dangerous formula cells under a documented policy, enforce final byte and row limits, and preserve the original bytes. Establish a conditional write whose commit is atomic with respect to the version read, including edits from other SharePoint users. Test conflict and ambiguous-result behavior and avoid automatically retrying uncertain writes.

## Deployment and privacy

Terminate TLS at a trusted proxy, preserve the public Host header and restrict direct access to the listener. The service checks Host and Origin, limits request sizes and concurrent requests, and sets a per-request deadline. Apply network rate limits at the proxy. The Docker image runs as a non-root user and supports a read-only filesystem and read-only mounts.

The process writes only the tool name and outcome for each handled tool call. Use restricted access and retention for service and proxy logs. Keep real tenant IDs, resource IDs, credentials and documents out of commits. Authorized content sent to an AI service may be processed or retained by that provider. Review data handling and residency before using real content.

## Reporting

See the repository's [security policy](../SECURITY.md).
