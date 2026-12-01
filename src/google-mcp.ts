import { boundedBytes } from "./http-body.js";
import { ProviderError, ProviderLimitError } from "./provider.js";

const endpoint = "https://drivemcp.googleapis.com/mcp/v1";
const protocol = "2026-07-28";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REQUESTS = 160;

const readTools = [
  "get_file_metadata",
  "get_file_permissions",
  "get_shared_drive_metadata",
  "search_files",
  "download_file_content",
] as const;
type ReadTool = (typeof readTools)[number];

export function isAccessToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 8192 &&
    /^[A-Za-z0-9._~+/-]+=*$/.test(value)
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ProviderError();
  return value as Record<string, unknown>;
}

function responseMessage(value: unknown, id: number): unknown {
  const message = record(value);
  if (
    message.jsonrpc !== "2.0" ||
    message.id !== id ||
    Object.hasOwn(message, "error") ||
    Object.hasOwn(message, "method")
  )
    throw new ProviderError();
  const result = record(message.result);
  // Never answer elicitation or other input requests automatically.
  if (
    (result.isError !== undefined && result.isError !== false) ||
    Object.hasOwn(result, "inputRequests") ||
    Object.hasOwn(result, "requestState")
  )
    throw new ProviderError();
  if (Object.hasOwn(result, "structuredContent"))
    return record(result.structuredContent);
  const content = result.content;
  if (!Array.isArray(content) || content.length !== 1)
    throw new ProviderError();
  const part = record(content[0]);
  if (part.type !== "text" || typeof part.text !== "string")
    throw new ProviderError();
  return record(JSON.parse(part.text));
}

function parseSse(body: string, id: number): unknown {
  let final: unknown;
  let received = false;
  const events = body.replace(/\r\n?/g, "\n").split("\n\n");
  for (const event of events) {
    const data = event
      .split("\n")
      .filter((line) => line === "data" || line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    if (received) throw new ProviderError();
    const message = record(JSON.parse(data));
    if (
      message.jsonrpc === "2.0" &&
      !Object.hasOwn(message, "id") &&
      !Object.hasOwn(message, "result") &&
      !Object.hasOwn(message, "error") &&
      (message.method === "notifications/progress" ||
        message.method === "notifications/message")
    )
      continue;
    final = responseMessage(message, id);
    received = true;
  }
  if (!received) throw new ProviderError();
  return final;
}

/** Fixed read-only stateless MCP client; the AI cannot supply tool names or URLs. */
export class GoogleMcpClient {
  private remaining = MAX_REQUESTS;
  private sequence = 0;

  constructor(
    private readonly token: string,
    private readonly signal: AbortSignal,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    if (!isAccessToken(token)) throw new ProviderError();
  }

  get requestsLeft(): number {
    return this.remaining;
  }

  async call(
    tool: ReadTool,
    args: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    if (!readTools.includes(tool)) throw new ProviderError();
    this.signal.throwIfAborted();
    if (this.remaining === 0)
      throw new ProviderLimitError("provider_budget");
    this.remaining--;
    const id = ++this.sequence;
    const response = await this.fetcher(endpoint, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: this.signal,
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": protocol,
        "Mcp-Method": "tools/call",
        "Mcp-Name": tool,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: tool,
          arguments: args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": protocol,
            "io.modelcontextprotocol/clientInfo": {
              name: "document-guard",
              version: "0.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    if (response.status !== 200) {
      void response.body?.cancel().catch((): void => {});
      throw new ProviderError([403, 404, 410].includes(response.status));
    }
    const body = new TextDecoder("utf-8", { fatal: true }).decode(
      await boundedBytes(response, MAX_RESPONSE_BYTES),
    );
    const type = response.headers.get("content-type")?.split(";")[0]?.trim();
    if (type === "application/json")
      return responseMessage(JSON.parse(body), id);
    if (type === "text/event-stream") return parseSse(body, id);
    throw new ProviderError();
  }
}
