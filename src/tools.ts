import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Audit, Outcome, Tool } from "./audit.js";
import {
  assignedRoles,
  type Identity,
  isGraphId,
  type Policy,
} from "./policy.js";
import {
  type DocumentReader,
  ProviderLimitError as GraphLimitError,
} from "./provider.js";
import { pluginDescriptor } from "./plugins.js";
import { DocumentService } from "./service.js";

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

export function createDocumentTools(
  policy: Policy,
  identity: Identity,
  reader: (signal: AbortSignal) => Promise<DocumentReader>,
  audit: Audit,
  parentSignal?: AbortSignal,
): McpServer {
  const google = policy.provider === "google_drive";
  const label = google ? "Google Drive" : "SharePoint";
  const server = new McpServer({
    name: google ? "google-drive-secure" : "sharepoint-secure",
    version: "0.0.0",
  });
  let active = 0;
  const annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  };

  async function run(
    tool: Tool,
    operation: (reader: DocumentService) => Promise<
      object & {
        complete?: boolean;
        limits?: readonly string[];
      }
    >,
  ): Promise<CallToolResult> {
    let outcome: Outcome = "rejected";
    if (active >= 8)
      return {
        isError: true,
        content: [{ type: "text", text: "Service busy." }],
      };
    active++;
    const deadline = AbortSignal.timeout(20_000);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, deadline])
      : deadline;
    try {
      if (!assignedRoles(policy, identity)?.length)
        throw new Error("Unassigned user.");
      signal.throwIfAborted();
      const adapter = await reader(signal);
      signal.throwIfAborted();
      const result = await operation(
        new DocumentService(policy, identity, adapter),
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
                ? `${label} scan limit reached before results could be verified.`
                : `${label} operation unavailable or denied.`,
          },
        ],
      };
    } finally {
      active--;
      try {
        audit(tool, outcome);
      } catch {
        // A logging failure must not change authorization or disclose sink errors.
      }
    }
  }

  server.registerTool(
    "list_resource_roots",
    {
      description: `Find your configured ${label} roots and their allowed operations without supplying provider IDs.`,
      inputSchema: z.strictObject({}),
      annotations,
    },
    (): Promise<CallToolResult> =>
      run("list_resource_roots", (reader) => reader.roots()),
  );
  server.registerTool(
    "search",
    {
      description: `Find readable TXT and CSV documents by filename substring across your authorized ${label} search roots. Results are bounded. Check the scan metadata before treating an empty result as exhaustive.`,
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
      description: `Fetch the full text of an authorized ${label} document using its search result ID.`,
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
      description: `Get metadata for an authorized ${label} item by drive and item ID.`,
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
      description: `List authorized immediate children of a ${label} folder, as a bounded sample.`,
      inputSchema: ref,
      annotations,
    },
    (input): Promise<CallToolResult> =>
      run("list_files", (reader) => reader.discover(input, "list")),
  );
  server.registerTool(
    "search_files",
    {
      description: `Search authorized filenames within a ${label} folder using a bounded substring scan.`,
      inputSchema: scopedSearch,
      annotations,
    },
    ({ query, ...input }): Promise<CallToolResult> =>
      run("search_files", (reader) => reader.discover(input, "search", query)),
  );
  // Registration is an administrator opt-in; authorization is per invocation.
  const roles = assignedRoles(policy, identity) ?? [];
  for (const name of policy.plugins ?? []) {
    if (
      !roles.some((role) =>
        policy.roles[role]?.some((rule) => rule.operations.includes(name)),
      )
    )
      continue;
    const plugin = pluginDescriptor(name);
    server.registerTool(
      name,
      {
        description: plugin.description,
        inputSchema: ref.extend({ parameters: plugin.parameters }),
        annotations,
      },
      ({ parameters, ...input }): Promise<CallToolResult> =>
        run(name, (reader) => reader.executePlugin(input, name, parameters)),
    );
  }
  return server;
}
