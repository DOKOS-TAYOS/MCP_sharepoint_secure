import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assistantGuide,
  googleTemplate,
  microsoftTemplate,
} from "../studio/templates.mjs";

test("deployment templates contain only static placeholders", () => {
  assert.match(microsoftTemplate, /ENTRA_CLIENT_SECRET_FILE=\/run\//);
  assert.doesNotMatch(microsoftTemplate, /^ENTRA_CLIENT_SECRET=/m);
  assert.match(microsoftTemplate, /https:\/\/mcp\.example\.test\/mcp/);
  const client = JSON.parse(googleTemplate).mcpServers["google-document-guard"];
  assert.equal(client.command, "node");
  assert.deepEqual(client.args, [
    "/path/to/repository/dist/google-local.js",
    "/private/policy.yaml",
    "/private/google-token.json",
  ]);
  assert.match(assistantGuide, /synthetic or explicitly anonymized/i);
  assert.match(assistantGuide, /Human approval/);
});
