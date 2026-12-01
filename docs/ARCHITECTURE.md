# Architecture

The service is a single process. An administrator supplies a policy file and deployment settings at startup. The policy remains immutable until restart.

| Module                                             | Responsibility                                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/yaml.ts`, `src/config.ts`, `src/policy.ts`    | Read bounded YAML or JSON, validate the canonical schema and make authorization decisions.                             |
| `src/auth.ts`                                      | Verify a tenant-specific Entra access token with JOSE and exchange it through MSAL for delegated Graph access.         |
| `src/server.ts`, `src/main.ts`, `src/audit.ts`     | Set up MCP transport, validate requests and emit minimal JSON tool events.                                             |
| `src/graph.ts`, `src/http-body.ts`                 | Read bounded Microsoft Graph v1.0 responses, verify drive and item IDs, resolve current ancestry and handle downloads. |
| `src/service.ts`                                   | Apply the same policy engine to direct access, queried folders and every discovery result.                             |
| `src/csv-append.ts`                                | Validate existing CSV and new rows and construct replacement bytes offline.                                            |
| `src/cli.mjs`, `config/`                           | Validate policy and review simulated access locally using fictional examples.                                          |
| `tests/`, `.github/workflows/ci.yml`, `Dockerfile` | Verify the service without credentials on Windows and Linux and build the Linux container.                             |

## Request flow

1. The endpoint checks the request host and any Origin header, verifies the Entra bearer and accepts a bounded JSON-RPC message. Discovery advertises the public MCP URL and tenant issuer. The SDK handles MCP initialization, tool discovery and calls.
2. A tool call exchanges the incoming assertion for a separate delegated Graph token with `Sites.Selected`. A local rule for the operation and drive must exist before an item is requested from Graph.
3. Root discovery starts from assigned read-only rules, resolves configured IDs with the caller's delegated token and returns verified roots and operations. Direct access checks the operation and drive against the same grants before looking up the item. The Graph adapter walks ancestry to the drive root and rereads the leaf to catch moves during the walk. It rejects foreign drives, external references, unsupported facets and cycles. The policy engine checks the verified facts against one complete rule.
4. Listing reads immediate children. Search walks authorized folders breadth first and matches filenames. Candidate IDs from each page are resolved independently. The server saves budget to check each match again, then rechecks the scoped root. ChatGPT search shares one request and candidate budget across configured search roots and requires a read grant for each result. Overlapping roots produce one result per item.
5. Reading checks the configured extension, version tag and byte cap. It compares all observed ancestry and metadata again before following a signed download redirect and after reading the bytes. It returns UTF-8 text only after these checks agree.

The cost of resolving one item is linear in its ancestor depth, up to 24 ancestors. Discovery and searches return at most 20 results and indicate when a bound was reached. The [tool guide](CONFIGURATION.md#use-the-read-tools) describes the shared budgets and status fields.

## Shared restrictions and provider expansion

`src/restrictions.ts` implements provider-neutral additional restrictions over verified facts. The existing policy validator and authorization decision enforce them; there is no separate authorization path. The current Microsoft adapter supplies ancestor names and MIME metadata. Sharing remains unknown and therefore denied whenever a sharing restriction is configured. Name matching uses a bounded greedy glob algorithm, O(pattern length × name length) worst-case per pattern, with linear temporary memory and strict size/list/aggregate pattern bounds.

The common `DocumentReader` interface in `src/provider.ts` separates trusted item resolution, bounded enumeration, content retrieval and request accounting from the authorization/search service. `src/tools.ts` registers the same seven core read-only MCP tools for each provider plus explicitly enabled and assigned read-only plugins. Microsoft retains its Entra/Graph HTTP entry point; `src/google-local.ts` uses stdio for one Google account, `src/google-auth.ts` binds it to a Google subject, and `src/google-login.ts` provides the local OAuth pilot. `src/google-mcp.ts` implements a narrow stateless client for the official Drive MCP 2026-07-28 protocol, with JSON and bounded SSE response handling. `src/google-drive.ts` maps documented Drive metadata and sharing evidence to verified snapshots. No direct Drive REST fallback is used. Google has a separate 160-call budget per operation; discovery reserves conservative adapter-specific recheck costs.

The Google policy schema (version 2) is restricted to one subject with no group assignments. Native Google document formats, multi-user remote Google OAuth, incoming shares without complete ancestry and arbitrary regex are not enabled. See [Google pilot setup](GOOGLE_DRIVE.md) for precise limitations.

## Trusted operation registry

`src/plugin-catalog.ts` defines installed operation names and descriptions without runtime dependencies. The parser accepts an optional global list of enabled plugin names and operation grants in normal role rules. `src/plugins.ts` associates each installed operation with a strict parameter schema and a typed, synchronous handler. `src/tools.ts` registers only enabled operations granted by at least one of the authenticated user's roles. `DocumentService.executePlugin` requires both a complete plugin rule and a complete ordinary read rule against the same verified snapshot, then uses the existing bounded read and recheck path. The handler receives only authorized bytes, decoded text, parsed parameters and rule limits, never an adapter or credential. It returns a small numeric/boolean result. The preview calls the same offline append function; nothing is persisted or sent upstream. The registry is compiled-in and trusted, not a sandbox for third-party code.

See [custom operations](PLUGINS.md) for configuration, extension steps and testing. Real provider mutations remain disabled.

## Offline CSV append

`appendCsv(existing, rows, limits)` takes existing UTF-8 bytes, an array of ordered string rows, and mandatory `columns`, `max_file_bytes` and `max_rows_per_call` limits. It returns a new buffer or throws `CsvAppendError`. The caller must enforce policy separately.

```js
import { appendCsv } from "./dist/csv-append.js";

const existing = Buffer.from("name,note\r\n");
const updated = appendCsv(existing, [["Demo", "Checked"]], {
  columns: ["name", "note"],
  max_file_bytes: 4096,
  max_rows_per_call: 10,
});
```

The parser checks every record against the exact ordered header. It accepts a BOM, quoted fields and CRLF, LF or CR record endings. The serializer uses the first record ending from the source, or CRLF for a header without a terminator. It adds a separator when needed and keeps the original bytes as the exact prefix. Encoded byte limits include separators, quotes and escapes. The row limit counts rows supplied for this append. The module performs no file I/O or network requests. [Node.js CSV](https://csv.js.org/)

## Integration and remaining work

The pinned official MCP SDK provides transport and tool registration. Microsoft MSAL provides the Entra OBO protocol and Microsoft Graph types describe the metadata wire contract. The Graph request layer uses native Fetch to enforce fixed read-only routes, stream limits and manual redirect handling. The Softeria server was reviewed at version 0.196.0. Its broader generated Graph tool surface was unnecessary for this service's four routes. [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) · [Microsoft Graph types](https://github.com/microsoftgraph/msgraph-typescript-typings) · [Softeria MS 365 MCP server](https://github.com/Softeria/ms-365-mcp-server)

The [administrator checklist](CONFIGURATION.md#verify-in-a-real-tenant) is the next gate. It covers discovery and client authentication, delegated permissions, ID and parent shapes, downloads, moves and revocation. The mocks do not establish atomicity for reads during concurrent changes. [Microsoft Graph content download](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0)

Runtime integration of CSV append remains subject to the [write gate](SECURITY.md#write-gate).
