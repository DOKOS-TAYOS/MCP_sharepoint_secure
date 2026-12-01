import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Audit, Outcome, Tool } from "./audit.js";
import { authority, type AuthenticatedRequest, MCP_SCOPE } from "./auth.js";
import { GraphLimitError, GraphReader } from "./graph.js";
import { assignedRoles, isGraphId, type Policy } from "./policy.js";
import { SharePointReader } from "./service.js";

interface ServerSettings {
  readonly policy: Policy;
  readonly publicUrl: URL;
  readonly audience: string;
  readonly downloadHosts: ReadonlySet<string>;
}
interface Dependencies {
  authenticate(assertion: string): Promise<AuthenticatedRequest>;
  exchange(assertion: string, signal: AbortSignal): Promise<string>;
  readonly fetcher?: typeof fetch;
  readonly audit: Audit;
}

const endpoint = "/mcp";
const discovery = "/.well-known/oauth-protected-resource/mcp";
const MAX_ACTIVE = 8;
const MAX_BODY_BYTES = 16 * 1024;
const deadlineMs = 20_000;

const id = z.string().refine(isGraphId);
const ref = z.strictObject({ drive_id: id, item_id: id });
const query = z.string().trim().min(1).max(100);
const scopedSearch = ref.extend({ query });
const documentId = z
  .string()
  .max(1025)
  .transform((value, context) => {
    const [drive_id, item_id, extra] = value.split(".");
    if (extra === undefined && isGraphId(drive_id) && isGraphId(item_id))
      return { drive_id, item_id };
    context.addIssue({ code: "custom", message: "Invalid document ID." });
    return z.NEVER;
  });
const documentSummary = z.strictObject({
  id: z.string(),
  title: z.string(),
  url: z.string(),
});

function toolsFor(
  settings: ServerSettings,
  dependencies: Dependencies,
  session: AuthenticatedRequest,
  signal: AbortSignal,
): McpServer {
  const server = new McpServer({ name: "sharepoint-secure", version: "0.0.0" });
  const annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  };

  async function run(
    tool: Tool,
    operation: (reader: SharePointReader) => Promise<
      object & {
        complete?: boolean;
        limits?: readonly string[];
      }
    >,
  ): Promise<CallToolResult> {
    let outcome: Outcome = "rejected";
    try {
      if (!assignedRoles(settings.policy, session.identity)?.length)
        throw new Error("Unassigned user.");
      signal.throwIfAborted();
      const token = await dependencies.exchange(session.assertion, signal);
      signal.throwIfAborted();
      const graph = new GraphReader(
        token,
        settings.downloadHosts,
        signal,
        dependencies.fetcher,
      );
      const result = await operation(
        new SharePointReader(settings.policy, session.identity, graph),
      );
      signal.throwIfAborted();
      const { complete, limits, ...compatiblePayload } = result;
      outcome = complete === false ? "partial" : "success";
      const payload = tool === "search" ? compatiblePayload : result;
      return {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
        ...(tool === "search"
          ? { _meta: { "sharepointSecure/scan": { complete, limits } } }
          : {}),
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text:
              error instanceof GraphLimitError
                ? "SharePoint scan limit reached before results could be verified."
                : "SharePoint operation unavailable or denied.",
          },
        ],
      };
    } finally {
      try {
        dependencies.audit(tool, outcome);
      } catch {
        // A logging failure must not change authorization or disclose sink errors.
      }
    }
  }

  server.registerTool(
    "list_resource_roots",
    {
      description:
        "Find your configured SharePoint roots and their allowed operations without supplying Graph IDs.",
      inputSchema: z.strictObject({}),
      annotations,
    },
    (): Promise<CallToolResult> =>
      run("list_resource_roots", (reader) => reader.roots()),
  );
  server.registerTool(
    "search",
    {
      description:
        "Find readable TXT and CSV documents by filename substring across your authorized SharePoint search roots. Results are bounded. Check the scan metadata before treating an empty result as exhaustive.",
      inputSchema: z.strictObject({ query }),
      outputSchema: z.strictObject({ results: z.array(documentSummary) }),
      annotations,
    },
    ({ query }): Promise<CallToolResult> =>
      run("search", (reader) => reader.search(query)),
  );
  server.registerTool(
    "fetch",
    {
      description:
        "Fetch the full text of an authorized SharePoint document using its search result ID.",
      inputSchema: z.strictObject({ id: documentId }),
      outputSchema: documentSummary.extend({ text: z.string() }),
      annotations,
    },
    ({ id }): Promise<CallToolResult> =>
      run("fetch", (reader) => reader.fetch(id)),
  );
  server.registerTool(
    "get_metadata",
    {
      description:
        "Get metadata for an authorized SharePoint item by drive and item ID.",
      inputSchema: ref,
      annotations,
    },
    (input): Promise<CallToolResult> =>
      run("get_metadata", async (reader) => ({
        item: await reader.getMetadata(input),
      })),
  );
  server.registerTool(
    "read_file",
    {
      description: "Read a small authorized UTF-8 TXT or CSV file.",
      inputSchema: ref,
      annotations,
    },
    (input): Promise<CallToolResult> =>
      run("read_file", async (reader) => ({
        text: (await reader.fetch(input)).text,
      })),
  );
  server.registerTool(
    "list_files",
    {
      description:
        "List authorized immediate children of a SharePoint folder, as a bounded sample.",
      inputSchema: ref,
      annotations,
    },
    (input): Promise<CallToolResult> =>
      run("list_files", (reader) => reader.discover(input, "list")),
  );
  server.registerTool(
    "search_files",
    {
      description:
        "Search authorized filenames within a SharePoint folder using a bounded substring scan.",
      inputSchema: scopedSearch,
      annotations,
    },
    ({ query, ...input }): Promise<CallToolResult> =>
      run("search_files", (reader) => reader.discover(input, "search", query)),
  );
  return server;
}

function reply(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

async function requestBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  // Keep the socket available for the HTTP error response if the limit is exceeded.
  for await (const chunk of request.iterator({
    destroyOnReturn: false,
  }) as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) throw new Error("Request too large.");
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks, length),
    ),
  );
}

export function createMcpHttpServer(
  settings: ServerSettings,
  dependencies: Dependencies,
): Server {
  let active = 0;

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    // Each accepted request is independent. Closing the connection also bounds slow/oversized bodies.
    response.setHeader("Connection", "close");
    if (
      request.headersDistinct.host?.length !== 1 ||
      request.headers.host !== settings.publicUrl.host ||
      (request.headersDistinct.origin?.length ?? 0) > 1 ||
      (request.headers.origin !== undefined &&
        request.headers.origin !== settings.publicUrl.origin)
    ) {
      return reply(response, 403, { error: "Request rejected." });
    }
    if (request.url === discovery && request.method === "GET") {
      return reply(response, 200, {
        resource: settings.publicUrl.href,
        authorization_servers: [`${authority(settings.policy.tenant_id)}/v2.0`],
        scopes_supported: [`api://${settings.audience}/${MCP_SCOPE}`],
        bearer_methods_supported: ["header"],
      });
    }
    if (request.url !== endpoint)
      return reply(response, 404, { error: "Route unavailable." });
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return reply(response, 405, { error: "Method unavailable." });
    }
    if (active >= MAX_ACTIVE)
      return reply(response, 503, { error: "Service busy." });

    active++;
    const disconnected = new AbortController();
    response.once("close", (): void => disconnected.abort());
    const signal = AbortSignal.any([
      disconnected.signal,
      AbortSignal.timeout(deadlineMs),
    ]);
    try {
      const authorization = request.headers.authorization;
      const assertion = /^Bearer ([\w.-]+)$/i.exec(authorization ?? "")?.[1];
      let session: AuthenticatedRequest;
      try {
        if (
          !assertion ||
          assertion.length > 12_288 ||
          request.headersDistinct.authorization?.length !== 1
        ) {
          throw new Error("Invalid authorization header.");
        }
        session = await dependencies.authenticate(assertion);
      } catch {
        const metadataUrl = new URL(discovery, settings.publicUrl).href;
        response.setHeader(
          "WWW-Authenticate",
          `Bearer resource_metadata="${metadataUrl}"`,
        );
        return reply(response, 401, {
          error: "Valid delegated credentials required.",
        });
      }
      if (
        request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
          "application/json" ||
        request.headers["content-encoding"] !== undefined
      ) {
        return reply(response, 415, { error: "Expected uncompressed JSON." });
      }
      const length = request.headers["content-length"];
      if (length !== undefined && Number(length) > MAX_BODY_BYTES)
        return reply(response, 413, { error: "Request too large." });
      let body: unknown;
      try {
        body = await requestBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw new Error("Invalid message.");
      } catch {
        return reply(response, 400, {
          error: "Invalid or oversized JSON-RPC message.",
        });
      }
      signal.throwIfAborted();
      const mcp = toolsFor(settings, dependencies, session, signal);
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
      });
      try {
        await mcp.connect(transport);
        await transport.handleRequest(request, response, body);
      } finally {
        await mcp.close();
      }
    } finally {
      active--;
    }
  }

  return createServer(
    {
      headersTimeout: 10_000,
      requestTimeout: 20_000,
      maxHeaderSize: 16_384,
      connectionsCheckingInterval: 1000,
    },
    (request, response): void => {
      void handle(request, response).catch((): void => {
        if (!response.headersSent && !response.destroyed)
          reply(response, 500, { error: "Request failed." });
        else response.destroy();
      });
    },
  );
}
