import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { z } from "zod";
import { googleAccount, type GoogleCredential } from "./google-auth.js";
import { GoogleDriveReader } from "./google-drive.js";
import { GoogleMcpClient, isAccessToken } from "./google-mcp.js";
import { boundedBytes } from "./http-body.js";
import { readConfig } from "./yaml.js";

const readScope = "https://www.googleapis.com/auth/drive.readonly";
const clientSchema = z.object({
  installed: z.object({
    client_id: z
      .string()
      .regex(/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/),
    client_secret: z.string().min(1).max(2048),
  }),
});
const tokenSchema = z.object({
  access_token: z.string().refine(isAccessToken),
  expires_in: z.number().int().positive().max(3600),
  token_type: z.string(),
  scope: z.string().max(2048),
});

type DesktopClient = z.infer<typeof clientSchema>["installed"];

async function authorizeInBrowser(
  client: DesktopClient,
): Promise<{ code: string; verifier: string; redirectUri: string }> {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let redirectUri = "";
  let accept: (code: string) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const codePromise = new Promise<string>((resolve, fail) => {
    accept = resolve;
    reject = fail;
  });
  const server = createServer(
    { requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 8192 },
    (request, response): void => {
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("Connection", "close");
      if (
        !redirectUri ||
        request.method !== "GET" ||
        request.headers.host !== new URL(redirectUri).host ||
        !request.url?.startsWith("/?")
      ) {
        response.writeHead(400).end("Request rejected.");
        return;
      }
      const url = new URL(request.url, redirectUri);
      if (
        url.origin !== new URL(redirectUri).origin ||
        url.pathname !== "/" ||
        url.searchParams.getAll("state").length !== 1 ||
        url.searchParams.get("state") !== state
      ) {
        response.writeHead(400).end("Request rejected.");
        return;
      }
      const code = url.searchParams.get("code");
      if (
        url.searchParams.has("error") ||
        url.searchParams.getAll("code").length !== 1 ||
        !code ||
        code.length > 4096
      ) {
        response.writeHead(400).end("Authorization rejected.");
        reject(new Error("Google authorization rejected."));
        return;
      }
      response.once("finish", () => accept(code));
      response.end(
        "Authorization received. Close this tab and return to the terminal.",
      );
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Loopback listener unavailable.");
  }
  redirectUri = "http://127.0.0.1:" + address.port + "/";
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email " + readScope,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    access_type: "online",
    prompt: "consent",
  }).toString();
  console.error("Open this URL in your browser on this computer:");
  console.error(url.href);
  const timeout = setTimeout(
    () => reject(new Error("Google authorization expired.")),
    180_000,
  );
  try {
    return { code: await codePromise, verifier, redirectUri };
  } finally {
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
  }
}

async function exchange(
  client: DesktopClient,
  authorization: Awaited<ReturnType<typeof authorizeInBrowser>>,
): Promise<GoogleCredential> {
  const signal = AbortSignal.timeout(20_000);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal,
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      grant_type: "authorization_code",
      code: authorization.code,
      code_verifier: authorization.verifier,
      redirect_uri: authorization.redirectUri,
    }),
  });
  if (response.status !== 200) {
    void response.body?.cancel().catch((): void => {});
    throw new Error("Google token exchange rejected.");
  }
  const token = tokenSchema.parse(
    JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await boundedBytes(response, 16 * 1024),
      ),
    ),
  );
  const scopes = new Set(token.scope.split(/\s+/).filter(Boolean));
  if (
    token.token_type.toLowerCase() !== "bearer" ||
    !scopes.has(readScope) ||
    !scopes.has("openid") ||
    (!scopes.has("email") &&
      !scopes.has("https://www.googleapis.com/auth/userinfo.email")) ||
    [...scopes].some(
      (scope) =>
        ![
          readScope,
          "openid",
          "email",
          "https://www.googleapis.com/auth/userinfo.email",
        ].includes(scope),
    )
  )
    throw new Error("Google did not confirm the requested read-only scopes.");
  const expiresAt = Date.now() + token.expires_in * 1000;
  const account = await googleAccount(token.access_token, signal);
  const credential = {
    account_id: account.sub,
    access_token: token.access_token,
    expires_at: expiresAt,
  };
  // Resolve the root using the official MCP before reporting a usable pilot login.
  const reader = new GoogleDriveReader(
    new GoogleMcpClient(token.access_token, signal),
    account.email,
    false,
  );
  console.error("Google account ID: " + account.sub);
  console.error("My Drive root ID: " + (await reader.rootId()));
  return credential;
}

try {
  const [clientPath, outputPath, ...extra] = process.argv.slice(2);
  if (!clientPath || !outputPath || extra.length)
    throw new Error("Expected desktop client JSON and new credential path.");
  const client = clientSchema.parse(readConfig(clientPath)).installed;
  const credential = await exchange(client, await authorizeInBrowser(client));
  writeFileSync(outputPath, JSON.stringify(credential) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.error("Saved an expiring read-only credential.");
} catch {
  console.error("Google login rejected. Check local setup and OAuth consent.");
  process.exitCode = 1;
}
