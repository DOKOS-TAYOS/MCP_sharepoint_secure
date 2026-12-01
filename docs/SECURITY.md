# Security model and limitations

## Verified in this stage

The local policy evaluator denies by default, checks the configured tenant, individual and group assignments, drive/item scope, recursive ancestry, resource kind, external references, operation, extension and configured size/row constraints. The validator rejects unknown fields, unsupported operations and invalid cross-references. Tests exercise representative positive and adversarial cases. These are unit-level properties, not a penetration test or end-to-end guarantee.

## Trust boundary

The MCP client and document contents are untrusted. Never pass client-supplied identity, ancestry, size, external-reference flags or row counts to the policy engine as verified facts. In the future service, use a validated Entra access token for the MCP resource and a separate delegated Graph token acquired through an official library. Validate issuer, audience, tenant, lifetime, delegated scope and user identity. Do not pass an MCP bearer token through to Graph or silently use an application-wide token. Reject unsupported group overage and invalid or unverifiable membership; define revocation behavior and token/cache lifetime before production.

Native permission assignments must be tested separately. The intended effective decision is the intersection of native user permissions, application grants, local policy and implemented capabilities. Stable resource IDs do not alone prove current ancestry. Resolve current metadata with bounded calls, reject external references and handle moves/renames and the metadata-to-content race; deny if a safe check cannot be established. Never forward preauthenticated download URLs or bearer tokens to the AI. Bound downloads and responses, do not log document contents or tokens, and keep configuration and secrets out of MCP resources/tools.

## Write gate

`append_csv` is only a simulated policy operation. No SharePoint mutation exists. Before enabling append, use a maintained CSV parser/serializer, validate the existing file and new rows, reject dangerous formula cells under a documented policy, enforce final byte and row limits, and preserve the original bytes. Establish a conditional write whose commit is atomic with respect to the version read, including edits from other SharePoint users. Test conflict and ambiguous-result behavior; do not automatically retry uncertain writes. If the selected Graph endpoint cannot guarantee this, ship read-only. This is append-only through the MCP, not immutable storage.

## Deployment and privacy

No server, Graph access, authentication, rate limiting, audit sink, TLS or Docker deployment exists yet. Do not expose the offline CLI over a network. Before publishing, verify HTTPS, origin/host checks, safe outbound redirects, credential isolation, request limits, log redaction/retention, dependency provenance, and least-privilege container execution. Keep real tenant IDs, resource IDs, audit logs, credentials and documents out of public commits. Authorized content sent to an AI service may be processed or retained by that provider; self-hosting does not itself establish GDPR compliance or data residency.

## Reporting

See the repository's [security policy](../SECURITY.md).
