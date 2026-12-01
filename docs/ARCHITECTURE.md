# Architecture

The service is a single process. An administrator supplies a policy file and deployment settings at startup. The policy remains immutable until restart.

| Module                                             | Responsibility                                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/yaml.ts`, `src/config.ts`, `src/policy.ts`    | Read bounded YAML or JSON, validate the canonical schema and make authorization decisions.                             |
| `src/auth.ts`                                      | Verify a tenant-specific Entra access token with JOSE and exchange it through MSAL for delegated Graph access.         |
| `src/server.ts`, `src/main.ts`                     | Set up the official MCP SDK's stateless Streamable HTTP server, validate requests and emit audit events.               |
| `src/graph.ts`, `src/http-body.ts`                 | Read bounded Microsoft Graph v1.0 responses, verify drive and item IDs, resolve current ancestry and handle downloads. |
| `src/service.ts`                                   | Apply the same policy engine to direct access, queried folders and every discovery result.                             |
| `src/cli.mjs`, `config/`                           | Validate policy and review simulated access locally using fictional examples.                                          |
| `tests/`, `.github/workflows/ci.yml`, `Dockerfile` | Verify the service without credentials on Windows and Linux and build the Linux container.                             |

## Request flow

1. The endpoint checks the request host and any Origin header, verifies the Entra bearer and accepts a bounded JSON-RPC message. Discovery advertises the public MCP URL and tenant issuer. The SDK handles MCP initialization, tool discovery and calls.
2. A tool call exchanges the incoming assertion for a separate delegated Graph token with `Sites.Selected`. A local rule for the operation and drive must exist before an item is requested from Graph.
3. The Graph adapter reads the item by stable ID and walks its current parents to the drive root. It rejects foreign drives, external references, unsupported facets and cycles. The policy engine checks the verified facts against a single complete rule.
4. Listing reads immediate children. Search walks authorized folders breadth first and matches a case-insensitive substring in filenames. Candidate IDs from each page are resolved independently. The server verifies that each result still belongs to the expected folder and that its policy checks still pass before returning metadata.
5. Reading checks the configured extension and byte cap, retrieves the content, then re-resolves the complete ancestry and compares the item version and metadata. It returns UTF-8 text only after both checks agree.

The cost of resolving one item is linear in its ancestor depth, up to 24 ancestors. Discovery examines at most 64 candidate rows and four Graph pages per visited folder. Each tool uses at most 240 Graph or download requests, shares a 20-second request deadline, and returns at most 20 discovery results. Results are bounded samples. Pagination stays inside the server and the response contains no cursors, counts, previews or URLs from Graph.

## Integration and remaining work

The pinned official MCP SDK provides transport and tool registration. Microsoft MSAL provides the Entra OBO protocol and Microsoft Graph types describe the metadata wire contract. The Graph request layer uses native Fetch to enforce fixed read-only routes, stream limits and manual redirect handling. The Softeria server was reviewed at version 0.196.0. Its broader generated Graph tool surface was unnecessary for this service's four routes. [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) · [Microsoft Graph types](https://github.com/microsoftgraph/msgraph-typescript-typings) · [Softeria MS 365 MCP server](https://github.com/Softeria/ms-365-mcp-server)

The [administrator checklist](CONFIGURATION.md#verify-in-a-real-tenant) is the next gate. It covers discovery and client authentication, delegated permissions, ID and parent shapes, downloads, moves and revocation. The mocks do not establish atomicity for reads during concurrent changes. [Microsoft Graph content download](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0)

Before adding another operation, extend the narrow tool contract and route it through the existing policy decision. Add denial tests for every new capability. Any CSV append implementation must first meet the [write gate](SECURITY.md#write-gate).
