// Deliberately static placeholders: never interpolate tenant IDs or credentials.
export const microsoftTemplate = `# Fictional values: replace locally. Do not commit the real file.
# See docs/CONFIGURATION.md before deployment.
POLICY_FILE=/run/sharepoint-policy.yaml
PUBLIC_MCP_URL=https://mcp.example.test/mcp
ENTRA_CLIENT_ID=22222222-2222-2222-2222-222222222222
ENTRA_ALLOWED_CLIENT_IDS=33333333-3333-3333-3333-333333333333
ENTRA_CLIENT_SECRET_FILE=/run/sharepoint-client-secret
SHAREPOINT_DOWNLOAD_HOSTS=fixture.sharepoint.com
AUDIT_MODE=all
PORT=3000
`;

export const googleTemplate = JSON.stringify(
  {
    mcpServers: {
      "google-document-guard": {
        command: "node",
        args: [
          "/path/to/repository/dist/google-local.js",
          "/private/policy.yaml",
          "/private/google-token.json",
        ],
      },
    },
  },
  null,
  2,
);

export const assistantGuide = `# Reviewing a document-access policy with an external assistant

Use synthetic or explicitly anonymized data only. Do not attach real policies,
document bodies, client secrets, OAuth tokens, signed URLs or credential files.
Never ask the assistant to resolve actual identity or resource IDs.

Context: MCP SharePoint Secure, DOKOS-TAYOS/MCP_sharepoint_secure.
Read docs/CONFIGURATION.md, docs/GOOGLE_DRIVE.md for Google policies, and
docs/PLUGINS.md for plugin operations. The canonical schema is src/config.ts;
src/policy.ts and src/restrictions.ts define authorization behavior.

Task: review a fictional version 1 (Microsoft) or version 2 (Google Drive)
policy against the administrator's stated intended access. Preserve default
deny, provider boundaries, and all existing restrictions unless the
administrator explicitly requests a particular change. Do not invent IDs,
merge unrelated grants, combine constraints from separate rules, enable
plugins or expand permissions implicitly. Google groups are unsupported.
Runtime writes are disabled. Microsoft sharing facts are not verified.

Return a proposed complete JSON policy, a concise explanation of changes,
potential permission expansion, unresolved assumptions, and synthetic
allow/deny scenarios. Do not apply, deploy, execute commands or call providers.

Review the proposal locally in Configuration Studio. Use the canonical
validator, offline grants and simulated decisions, and compare against the
previous policy. A configured allow does not establish native provider access.
Human approval and the provider-specific live pilot checks remain mandatory.
`;

export function createTemplates() {
  const panel = document.querySelector("#templates");
  const kind = document.querySelector("#template-kind");
  const output = document.querySelector("#template-output");
  const download = document.querySelector("#template-download");
  const choices = {
    microsoft: ["server.local.env.example", microsoftTemplate],
    google: ["google-client.example.json", googleTemplate],
    assistant: ["assistant-review.md", assistantGuide],
  };
  function render() {
    output.textContent = choices[kind.value][1];
  }
  kind.addEventListener("change", render);
  download.addEventListener("click", () => {
    const [filename, content] = choices[kind.value];
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/plain;charset=UTF-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  });
  render();
  panel.hidden = false;
}
