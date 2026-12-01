import {
  ConfidentialClientApplication,
  type INetworkModule,
  type NetworkRequestOptions,
  type NetworkResponse,
} from "@azure/msal-node";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import { boundedBytes } from "./http-body.js";
import { isGuid, type Identity } from "./policy.js";

export const MCP_SCOPE = "SharePoint.Read";
export const GRAPH_ORIGIN = "https://graph.microsoft.com";
const GRAPH_SCOPE = "Sites.Selected";
const ENTRA_ORIGIN = "https://login.microsoftonline.com";

export interface AuthSettings {
  readonly tenant: string;
  readonly audience: string;
  readonly allowedClients: ReadonlySet<string>;
  readonly clientSecret: string;
}

export interface AuthenticatedRequest {
  readonly identity: Identity;
  readonly assertion: string;
}

export function authority(tenant: string): string {
  return `${ENTRA_ORIGIN}/${tenant}`;
}

export function createAuthenticator(
  settings: AuthSettings,
  key: JWTVerifyGetKey = createRemoteJWKSet(
    new URL(`${authority(settings.tenant)}/discovery/v2.0/keys`),
  ),
): (assertion: string) => Promise<AuthenticatedRequest> {
  return async (assertion: string): Promise<AuthenticatedRequest> => {
    const { payload } = await jwtVerify(assertion, key, {
      algorithms: ["RS256"],
      issuer: `${authority(settings.tenant)}/v2.0`,
      audience: settings.audience,
      requiredClaims: ["exp", "nbf", "iat", "sub"],
    });
    if (
      payload.ver !== "2.0" ||
      payload.tid !== settings.tenant ||
      payload.aud !== settings.audience ||
      !isGuid(payload.oid) ||
      !isGuid(payload.azp) ||
      !settings.allowedClients.has(payload.azp) ||
      payload.idtyp === "app" ||
      typeof payload.scp !== "string" ||
      !payload.scp.split(" ").includes(MCP_SCOPE)
    )
      throw new Error("Invalid delegated identity.");
    const groups: unknown = payload.groups;
    if (
      groups !== undefined &&
      (!Array.isArray(groups) ||
        groups.length > 200 ||
        !groups.every(isGuid) ||
        new Set(groups).size !== groups.length)
    ) {
      throw new Error("Invalid group claim.");
    }
    return {
      assertion,
      identity: {
        tenant_id: settings.tenant,
        user_id: payload.oid,
        group_ids:
          payload.hasgroups !== undefined ||
          payload._claim_names !== undefined ||
          payload._claim_sources !== undefined
            ? null
            : (groups ?? null),
      },
    };
  };
}

export function createGraphTokenExchange(
  settings: AuthSettings,
  fetcher: typeof fetch = fetch,
): (assertion: string, signal: AbortSignal) => Promise<string> {
  return async (assertion: string, signal: AbortSignal): Promise<string> => {
    // Keep MSAL's default in-memory cache local to this exchange.
    const client = new ConfidentialClientApplication({
      auth: {
        authority: authority(settings.tenant),
        clientId: settings.audience,
        clientSecret: settings.clientSecret,
      },
      system: { networkClient: entraNetwork(fetcher, signal) },
    });
    const result = await client.acquireTokenOnBehalfOf({
      oboAssertion: assertion,
      scopes: [`${GRAPH_ORIGIN}/${GRAPH_SCOPE}`],
      skipCache: true,
    });
    if (
      !result?.accessToken ||
      result.accessToken === assertion ||
      result.tokenType.toLowerCase() !== "bearer" ||
      !selectedScopes(result.scopes)
    ) {
      throw new Error("Selected delegated Graph access unavailable.");
    }
    return result.accessToken;
  };
}

function selectedScopes(scopes: readonly string[]): boolean {
  const graphScopes = [GRAPH_SCOPE, `${GRAPH_ORIGIN}/${GRAPH_SCOPE}`];
  return (
    scopes.some((scope) => graphScopes.includes(scope)) &&
    scopes.every((scope) =>
      [...graphScopes, "openid", "profile", "offline_access"].includes(scope),
    )
  );
}

function entraNetwork(
  fetcher: typeof fetch,
  signal: AbortSignal,
): INetworkModule {
  async function send<T>(
    method: "GET" | "POST",
    endpoint: string,
    options?: NetworkRequestOptions,
  ): Promise<NetworkResponse<T>> {
    const url = new URL(endpoint);
    if (url.origin !== ENTRA_ORIGIN || url.username || url.password)
      throw new Error("Unexpected Entra endpoint.");
    const response = await fetcher(url, {
      method,
      redirect: "error",
      signal,
      ...(options?.headers ? { headers: options.headers } : {}),
      ...(method === "POST" ? { body: options?.body ?? "" } : {}),
    });
    const bytes = await boundedBytes(response, 128 * 1024);
    const body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    ) as T;
    if (method === "POST" && response.ok) {
      // MSAL can substitute the requested scopes when the response omits scope.
      const { scope } = body as { scope?: unknown };
      if (
        typeof scope !== "string" ||
        !selectedScopes(scope.split(/\s+/).filter(Boolean))
      ) {
        throw new Error("Entra did not confirm the selected delegated scope.");
      }
    }
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body,
    };
  }
  return {
    sendGetRequestAsync: <T>(
      endpoint: string,
      options?: NetworkRequestOptions,
    ): Promise<NetworkResponse<T>> => send("GET", endpoint, options),
    sendPostRequestAsync: <T>(
      endpoint: string,
      options?: NetworkRequestOptions,
    ): Promise<NetworkResponse<T>> => send("POST", endpoint, options),
  };
}
