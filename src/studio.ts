import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { PolicyConfigError, parsePolicy } from "./config.js";
import { PLUGIN_DESCRIPTIONS, PLUGIN_NAMES } from "./plugin-catalog.js";
import { OPERATIONS } from "./policy.js";
import { createLocalAssistant, type LocalAiSettings } from "./studio-ai.js";
import { createCloudAssistant, type CloudAiSettings } from "./studio-cloud.js";
import { parseStudioCsv } from "./studio-csv.js";
import { syntheticPolicy } from "./studio-redact.js";
import { reviewStudioPolicy } from "./studio-review.js";
import { parseConfigText } from "./yaml.js";

const MAX_BYTES = 256 * 1024;

function respond(
  response: ServerResponse,
  status: number,
  type: string,
  body: string,
): void {
  response.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  response.end(body);
}

function json(response: ServerResponse, status: number, value: unknown): void {
  respond(
    response,
    status,
    "application/json; charset=utf-8",
    JSON.stringify(value),
  );
}

async function validate(
  request: IncomingMessage,
  response: ServerResponse,
  csvDelimiter?: "," | ";",
  review = false,
  assistant?: ReturnType<typeof createLocalAssistant>,
  redact = false,
): Promise<void> {
  const declared = request.headers["content-length"];
  if (declared !== undefined && Number(declared) > MAX_BYTES) {
    json(response, 413, { error: "Policy exceeds the size limit." });
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_BYTES) {
        json(response, 413, { error: "Policy exceeds the size limit." });
        return;
      }
      chunks.push(bytes);
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks, size),
    );
    if (csvDelimiter) {
      json(response, 200, parseStudioCsv(text, csvDelimiter));
      return;
    }
    if (redact) {
      json(response, 200, {
        document: JSON.stringify(
          syntheticPolicy(parseConfigText(text)),
          null,
          2,
        ),
      });
      return;
    }
    if (assistant) {
      json(response, 200, await assistant(text));
      return;
    }
    if (review) {
      json(response, 200, reviewStudioPolicy(text));
      return;
    }
    const draft = parseConfigText(text);
    const policy = parsePolicy(draft);
    const document = JSON.stringify(draft, null, 2);
    // Validate the actual exported representation, including its byte limit.
    parsePolicy(parseConfigText(document));
    json(response, 200, {
      document,
      provider: policy.provider ?? "microsoft",
      resources: Object.keys(policy.resources).length,
      roles: Object.keys(policy.roles).length,
      native_permissions_verified: false,
    });
  } catch (error) {
    json(response, 400, {
      error: assistant
        ? "Assistant unavailable, request budget exhausted, or proposal rejected."
        : error instanceof PolicyConfigError
          ? error.message
          : csvDelimiter
            ? "Malformed CSV or CSV limits exceeded."
            : "Invalid policy document.",
    });
  }
}

export function createStudioServer(
  settings?: LocalAiSettings,
  cloudSettings?: CloudAiSettings,
): Server {
  const cloud = cloudSettings ? createCloudAssistant(cloudSettings) : undefined;
  const assistant = settings ? createLocalAssistant(settings) : undefined;
  const assets = new Map([
    ["/", ["text/html; charset=utf-8", "index.html"]],
    ["/app.mjs", ["text/javascript; charset=utf-8", "app.mjs"]],
    ["/editor.mjs", ["text/javascript; charset=utf-8", "editor.mjs"]],
    ["/csv.mjs", ["text/javascript; charset=utf-8", "csv.mjs"]],
    ["/review.mjs", ["text/javascript; charset=utf-8", "review.mjs"]],
    ["/templates.mjs", ["text/javascript; charset=utf-8", "templates.mjs"]],
    ["/assistant.mjs", ["text/javascript; charset=utf-8", "assistant.mjs"]],
    ["/cloud.mjs", ["text/javascript; charset=utf-8", "cloud.mjs"]],
    ["/csv-import.mjs", ["text/javascript; charset=utf-8", "csv-import.mjs"]],
    ["/style.css", ["text/css; charset=utf-8", "style.css"]],
  ] as const);
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 5_000, maxHeaderSize: 8192 },
    (request, response) => {
      const address = server.address();
      const host =
        address && typeof address !== "string"
          ? `127.0.0.1:${address.port}`
          : "";
      const origin = `http://${host}`;
      if (
        !host ||
        request.headers.host !== host ||
        (request.headers.origin !== undefined &&
          request.headers.origin !== origin)
      ) {
        json(response, 403, { error: "Local origin required." });
        return;
      }
      if (
        request.method === "POST" &&
        [
          "/api/validate",
          "/api/csv",
          "/api/csv-semicolon",
          "/api/review",
          "/api/assistant",
          "/api/cloud",
          "/api/synthetic",
        ].includes(request.url ?? "")
      ) {
        if (
          request.headers.origin !== origin ||
          request.headers["content-type"] !== "text/plain;charset=UTF-8"
        ) {
          json(response, 403, {
            error: "Same-origin policy request required.",
          });
          return;
        }
        if (request.url === "/api/assistant" && !assistant) {
          json(response, 403, { error: "Local assistant is disabled." });
          return;
        }
        if (request.url === "/api/cloud" && !cloud) {
          json(response, 403, { error: "Cloud assistant is disabled." });
          return;
        }
        const delimiter =
          request.url === "/api/csv"
            ? ","
            : request.url === "/api/csv-semicolon"
              ? ";"
              : undefined;
        void validate(
          request,
          response,
          delimiter,
          request.url === "/api/review",
          request.url === "/api/assistant"
            ? assistant
            : request.url === "/api/cloud"
              ? cloud?.ask
              : undefined,
          request.url === "/api/synthetic",
        );
        return;
      }
      if (request.method === "GET" && request.url === "/api/catalog") {
        json(response, 200, {
          operations: OPERATIONS,
          local_assistant_enabled: assistant !== undefined,
          cloud_assistant_enabled: cloud !== undefined,
          cloud_model: cloudSettings?.model,
          cloud_remaining: cloud?.remaining(),
          plugins: PLUGIN_NAMES.map((name) => ({
            name,
            description: PLUGIN_DESCRIPTIONS[name],
          })),
        });
        return;
      }
      const asset = [...assets].find(([path]) => path === request.url)?.[1];
      if (request.method === "GET" && asset) {
        respond(
          response,
          200,
          asset[0],
          readFileSync(
            new URL(`../studio/${asset[1]}`, import.meta.url),
            "utf8",
          ),
        );
        return;
      }
      json(response, 404, { error: "Not found." });
    },
  );
  return server;
}
