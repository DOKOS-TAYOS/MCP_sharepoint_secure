import assert from "node:assert/strict";
import { before, test } from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import {
  authority,
  createAuthenticator,
  createGraphTokenExchange,
  GRAPH_ORIGIN,
  MCP_SCOPE,
} from "../dist/auth.js";

const tenant = "11111111-1111-1111-1111-111111111111";
const audience = "22222222-2222-2222-2222-222222222222";
const user = "33333333-3333-3333-3333-333333333333";
const app = "44444444-4444-4444-4444-444444444444";
const group = "55555555-5555-5555-5555-555555555555";
const issuer = `${authority(tenant)}/v2.0`;
const settings = {
  tenant,
  audience,
  allowedClients: new Set([app]),
  clientSecret: "fake-secret",
};
let key;
let otherKey;
let authenticate;

before(async () => {
  key = await generateKeyPair("RS256");
  otherKey = await generateKeyPair("RS256");
  authenticate = createAuthenticator(settings, async () => key.publicKey);
});

/** @param {import("jose").JWTPayload} override @param {CryptoKey} signingKey @returns {Promise<string>} */
function token(override = {}, signingKey = key.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: issuer,
    aud: audience,
    tid: tenant,
    azp: app,
    ver: "2.0",
    oid: user,
    sub: "subject",
    scp: MCP_SCOPE,
    nbf: now - 1,
    iat: now - 1,
    exp: now + 60,
    ...override,
  })
    .setProtectedHeader({ alg: "RS256" })
    .sign(signingKey);
}

test("Entra accepts signed delegated identity and uses only verified groups", async () => {
  const assertion = await token({ groups: [group] });
  assert.deepEqual(await authenticate(assertion), {
    assertion,
    identity: { tenant_id: tenant, user_id: user, group_ids: [group] },
  });
  for (const claims of [
    {},
    { hasgroups: true },
    { groups: [group], _claim_names: { groups: "src1" } },
  ]) {
    assert.deepEqual((await authenticate(await token(claims))).identity, {
      tenant_id: tenant,
      user_id: user,
      group_ids: null,
    });
  }
});

for (const [label, override] of Object.entries({
  "wrong audience": { aud: GRAPH_ORIGIN },
  "multiple audiences": { aud: [audience, GRAPH_ORIGIN] },
  "wrong issuer": { iss: "https://login.microsoftonline.com/common/v2.0" },
  "wrong tenant": { tid: group },
  "wrong client": { azp: group },
  "app token": { idtyp: "app" },
  "wrong token version": { ver: "1.0" },
  "missing object id": { oid: undefined },
  "invalid groups": { groups: ["invalid"] },
  "duplicate groups": { groups: [group, group] },
  "missing delegated scope": { scp: undefined, roles: [MCP_SCOPE] },
  "incorrect scope": { scp: `${MCP_SCOPE}.All` },
  "expired token": { exp: 1 },
  "future token": { nbf: 9999999999 },
})) {
  test(`Entra rejects ${label}`, async () => {
    await assert.rejects(authenticate(await token(override)));
  });
}

test("Entra rejects a signature from an unknown key", async () => {
  await assert.rejects(authenticate(await token({}, otherKey.privateKey)));
});

/** @param {string} scope @param {object[]} calls @returns {typeof fetch} */
function entraFixture(scope, calls) {
  return async (input, init) => {
    const url = new URL(input);
    calls.push({
      path: url.pathname,
      method: init.method,
      redirect: init.redirect,
      body: init.body,
    });
    const host = "login.microsoftonline.com";
    if (url.pathname === "/common/discovery/instance") {
      return Response.json({
        tenant_discovery_endpoint: `${issuer}/.well-known/openid-configuration`,
        metadata: [
          { preferred_network: host, preferred_cache: host, aliases: [host] },
        ],
      });
    }
    if (url.pathname.endsWith("/.well-known/openid-configuration")) {
      return Response.json({
        issuer,
        authorization_endpoint: `${authority(tenant)}/oauth2/v2.0/authorize`,
        token_endpoint: `${authority(tenant)}/oauth2/v2.0/token`,
        jwks_uri: `${authority(tenant)}/discovery/v2.0/keys`,
      });
    }
    assert.equal(url.pathname, `/${tenant}/oauth2/v2.0/token`);
    return Response.json({
      access_token: "mock-graph-access-token",
      scope,
      token_type: "Bearer",
      expires_in: 3600,
    });
  };
}

test("MSAL exchanges the incoming assertion using the tenant-selected delegated Graph scope", async () => {
  const calls = [];
  const exchange = createGraphTokenExchange(
    settings,
    entraFixture("Sites.Selected", calls),
  );
  assert.equal(
    await exchange("mock-mcp-assertion", AbortSignal.timeout(1000)),
    "mock-graph-access-token",
  );
  const post = calls.find((call) => call.method === "POST");
  const body = new URLSearchParams(post.body);
  assert.equal(body.get("assertion"), "mock-mcp-assertion");
  assert.equal(
    body.get("grant_type"),
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  assert.equal(body.get("requested_token_use"), "on_behalf_of");
  assert.equal(body.get("client_id"), audience);
  const graphScopes = body
    .get("scope")
    .split(" ")
    .filter((scope) => scope.startsWith(GRAPH_ORIGIN));
  assert.deepEqual(graphScopes, [`${GRAPH_ORIGIN}/Sites.Selected`]);
  assert.ok(calls.every((call) => call.redirect === "error"));
});

test("MSAL responses with broader or missing Graph scopes are rejected", async () => {
  for (const scope of ["Sites.Selected Sites.Read.All", "Sites.Read.All", ""]) {
    const exchange = createGraphTokenExchange(
      settings,
      entraFixture(scope, []),
    );
    await assert.rejects(
      exchange("mock-mcp-assertion", AbortSignal.timeout(1000)),
    );
  }
});
