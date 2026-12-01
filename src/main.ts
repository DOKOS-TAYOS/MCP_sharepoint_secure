import { readFileSync } from "node:fs";
import { createAudit } from "./audit.js";
import {
  createAuthenticator,
  createGraphTokenExchange,
  type AuthSettings,
} from "./auth.js";
import { isGuid } from "./policy.js";
import { createMcpHttpServer } from "./server.js";
import { loadPolicy } from "./yaml.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function start(): void {
  const policy = loadPolicy(required("POLICY_FILE"));
  if (policy.provider === "google_drive")
    throw new Error("Use the local Google Drive entry point.");
  const publicUrl = new URL(required("PUBLIC_MCP_URL"));
  if (
    publicUrl.protocol !== "https:" ||
    publicUrl.href !== `${publicUrl.origin}/mcp`
  )
    throw new Error("Invalid PUBLIC_MCP_URL.");
  const audience = required("ENTRA_CLIENT_ID");
  const allowedClients = required("ENTRA_ALLOWED_CLIENT_IDS")
    .split(",")
    .map((value) => value.trim());
  if (!isGuid(audience) || !allowedClients.every(isGuid))
    throw new Error("Invalid Entra application IDs.");
  const secretPath = process.env.ENTRA_CLIENT_SECRET_FILE;
  if (secretPath && process.env.ENTRA_CLIENT_SECRET)
    throw new Error("Use one Entra secret source.");
  const clientSecret = secretPath
    ? readFileSync(secretPath, "utf8").trim()
    : required("ENTRA_CLIENT_SECRET");
  if (!clientSecret) throw new Error("Empty Entra client secret.");
  const downloadHosts = required("SHAREPOINT_DOWNLOAD_HOSTS")
    .split(",")
    .map((value) => value.trim());
  if (
    !downloadHosts.every((host) =>
      /^[a-z0-9][a-z0-9-]*\.sharepoint\.com$/.test(host),
    )
  ) {
    throw new Error("Invalid SharePoint download host.");
  }
  const port = Number(process.env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid port.");
  const authSettings: AuthSettings = {
    tenant: policy.tenant_id,
    audience,
    allowedClients: new Set(allowedClients),
    clientSecret,
  };
  const server = createMcpHttpServer(
    { policy, publicUrl, audience, downloadHosts: new Set(downloadHosts) },
    {
      authenticate: createAuthenticator(authSettings),
      exchange: createGraphTokenExchange(authSettings),
      audit: createAudit(process.env.AUDIT_MODE ?? "all", console.info),
    },
  );
  server.on("error", (): void => {
    console.error("Could not start the MCP listener.");
    process.exitCode = 1;
  });
  server.listen(port, process.env.BIND_HOST ?? "127.0.0.1", (): void => {
    console.info("SharePoint MCP listener ready.");
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, (): void => {
      server.close();
    });
  }
}

try {
  start();
} catch {
  console.error(
    "Startup rejected. Check local policy and deployment settings.",
  );
  process.exitCode = 1;
}
