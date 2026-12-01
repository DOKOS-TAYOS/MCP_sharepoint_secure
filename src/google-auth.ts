import { z } from "zod";
import { isAccessToken } from "./google-mcp.js";
import { boundedBytes } from "./http-body.js";
import { isGoogleSubject, type Identity, type Policy } from "./policy.js";

const credentialSchema = z.strictObject({
  account_id: z.string().refine(isGoogleSubject),
  access_token: z.string().refine(isAccessToken),
  expires_at: z.number().int().positive(),
});
export type GoogleCredential = z.infer<typeof credentialSchema>;

const accountSchema = z.object({
  sub: z.string().refine(isGoogleSubject),
  email: z.email().max(320),
  email_verified: z.literal(true),
});
export type GoogleAccount = z.infer<typeof accountSchema>;

export function parseGoogleCredential(value: unknown): GoogleCredential {
  const parsed = credentialSchema.parse(value);
  if (parsed.expires_at <= Date.now()) throw new Error("Google token expired.");
  return Object.freeze(parsed);
}

export async function googleAccount(
  token: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<GoogleAccount> {
  if (!isAccessToken(token)) throw new Error("Invalid Google credential.");
  const response = await fetcher(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal,
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (response.status !== 200) {
    void response.body?.cancel().catch((): void => {});
    throw new Error("Google identity unavailable.");
  }
  return accountSchema.parse(
    JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await boundedBytes(response, 16 * 1024),
      ),
    ),
  );
}

export async function bindGoogleIdentity(
  policy: Policy,
  credential: GoogleCredential,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<{ identity: Identity; email: string }> {
  if (
    policy.provider !== "google_drive" ||
    policy.tenant_id !== credential.account_id ||
    credential.expires_at <= Date.now()
  )
    throw new Error("Google credential does not match the policy.");
  const account = await googleAccount(credential.access_token, signal, fetcher);
  if (account.sub !== policy.tenant_id)
    throw new Error("Google identity does not match the policy.");
  return {
    identity: {
      provider: "google_drive",
      tenant_id: account.sub,
      user_id: account.sub,
      group_ids: null,
    },
    email: account.email,
  };
}
