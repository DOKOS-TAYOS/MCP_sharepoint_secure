import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAudit } from "./audit.js";
import { bindGoogleIdentity, parseGoogleCredential } from "./google-auth.js";
import { GoogleDriveReader } from "./google-drive.js";
import { GoogleMcpClient } from "./google-mcp.js";
import { DocumentService } from "./service.js";
import { createDocumentTools } from "./tools.js";
import { loadPolicy, readConfig } from "./yaml.js";

async function start(): Promise<void> {
  const [policyPath, credentialPath, option, ...extra] = process.argv.slice(2);
  if (
    !policyPath ||
    !credentialPath ||
    extra.length ||
    (option !== undefined && option !== "--check")
  )
    throw new Error("Expected policy and credential paths.");
  const policy = loadPolicy(policyPath);
  const credential = parseGoogleCredential(readConfig(credentialPath));
  const { identity, email } = await bindGoogleIdentity(
    policy,
    credential,
    AbortSignal.timeout(20_000),
  );
  async function reader(signal: AbortSignal): Promise<GoogleDriveReader> {
    if (credential.expires_at <= Date.now())
      throw new Error("Google token expired.");
    return new GoogleDriveReader(
      new GoogleMcpClient(credential.access_token, signal),
      email,
      policy.restrictions?.sharing !== undefined,
    );
  }
  if (option === "--check") {
    const service = new DocumentService(
      policy,
      identity,
      await reader(AbortSignal.timeout(20_000)),
    );
    const result = await service.roots();
    console.log(
      JSON.stringify({
        account_verified: true,
        authorized_roots: result.roots.length,
        complete: result.complete,
        limits: result.limits,
      }),
    );
    return;
  }
  const server = createDocumentTools(
    policy,
    identity,
    reader,
    createAudit(process.env.AUDIT_MODE ?? "all", (line): void => {
      console.error(line);
    }),
  );
  await server.connect(new StdioServerTransport());
}

try {
  await start();
} catch {
  // Stdout is reserved for MCP. Never echo secrets or upstream errors.
  console.error("Google Drive local pilot startup rejected.");
  process.exitCode = 1;
}
