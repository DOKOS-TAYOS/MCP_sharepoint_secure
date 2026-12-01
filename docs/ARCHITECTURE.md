# Architecture and implementation roadmap

## Current modules

- `src/policy.ts`: typed domain model, trusted-fact checks, one authorization function, role resolution and deterministic complete-rule selection.
- `src/config.ts`: validation and immutable policy construction from parsed data.
- `src/cli.mjs`: administrator-only local initialization, validation and simulation commands.
- `config/`: fictional policy, identity and request examples.
- `tests/`: Node test runner tests covering validation, authorization and CLI behavior.

The authorization core is deliberately independent of MCP, Graph, network and parsing libraries. Its output is a necessary local decision, never sufficient for remote access. The current implementation has no third-party runtime dependency. The number of role/rule checks is linear in assigned roles and their rule counts; ancestor membership is linear in depth. The actual service must bound ancestry and configuration size. The core assumes an authenticated, verified identity and a current target resolved in the same tenant by the future adapter.

## Next implementation stages and acceptance gates

1. **Restore package installation and validate upstreams.** Generate a lockfile, verify supported Node/TypeScript versions, review licenses and dependencies, set up reproducible `npm ci`, lint/format and CI. Select maintained YAML and validation tooling; reject duplicate YAML/JSON keys and unsafe tags, bound configuration input, and keep one authoritative schema. Preserve current policy semantics and tests. Review the official MCP TypeScript SDK and Softeria Graph integration at identified versions; reuse only separable components after license review. No upstream code has been imported yet.
2. **Technical spike with a development tenant.** Verify OAuth discovery and remote client authentication, Entra delegated On-Behalf-Of, selected Graph permissions and exact resource assignments. Confirm user identity is maintained and Graph IDs, external items, ancestry, content redirects and version/conditional-write semantics. Record reproducible evidence, not assumptions. Do not expand to broad application scopes to get a passing demo. If real credentials are absent, implement tested mocks and mark live verification pending.
3. **Read-only MCP vertical slice.** Use the official SDK, supported remote HTTP transport, a verified request identity, and a narrow Graph adapter. Add `list_files`, `get_metadata`, `read_file`, then `search_files`; use TXT/CSV first. One shared authorization boundary must apply to direct access, listing, search and pagination. Resolve stable IDs server-side and revalidate current scope and native permissions. Never expose a raw Graph proxy. Add bounded response processing and sanitized error mapping. Test with two users, two libraries and external/moved items. Validate the specific search/fetch contracts of target clients. Do not enable a tool whose security is unverified.
4. **Append CSV.** Only after real conditional-write guarantees are established. Use a maintained parser, validate schema and new rows, preserve previous bytes, enforce caps on the final content, avoid formula injection and test external concurrent edits. No general overwrite or delete tool. Keep disabled if atomic conditional commit cannot be demonstrated.
5. **Administration and deployment.** Add a live `doctor`, structured audit events with minimal identifiers and no document content, configuration read-only mounting and restart-based updates, a non-root Docker image, documentation for Entra/SharePoint and compatible MCP clients, and explicit revocation guidance. Include exact setup, verification and rollback commands.
6. **Hardening and publication.** Adversarial integration tests, review of all data paths, dependency and secret scans, CI, third-party notices, reproducible image, public security policy and documented capability matrix. Keep version `0.0.0` until a usable, verified pilot exists. Repository visibility is a separate owner decision.

Validation references from the agreed plan (check current versions during the spike):

- https://github.com/modelcontextprotocol/typescript-sdk
- https://github.com/Softeria/ms-365-mcp-server
- https://github.com/paclabsnet/PortcullisMCP
- https://learn.microsoft.com/en-us/graph/permissions-selected-overview
- https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow
- https://modelcontextprotocol.io/specification/latest/basic/authorization

## Customization checklist

When adding an operation, update `OPERATIONS` and relevant matching constraints in `src/policy.ts`, validation in `src/config.ts`, and examples/tests together. Define a narrow input/output contract, keep identity and resolution in the trusted adapter, route through the authorization decision, and test positive and negative outcomes. When adding a document format, use a maintained parser and content validation independent of extension matching; bound resource use and returned data. Avoid generic plugin frameworks, independent policy services, databases and UI until a concrete requirement justifies them.
