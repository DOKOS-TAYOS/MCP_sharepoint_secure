# Contributing

Use Node.js 22.16+ and the pinned TypeScript development dependency. Run `npm run typecheck` and `npm test`. No network or tenant credentials are required by the current tests. Keep changes small, typed and readable, document security assumptions, add denial tests for every new capability and avoid putting real tenant metadata or secrets into fixtures. Use existing libraries for protocol, cryptography and complex file parsing. Do not add a dependency without reviewing maintenance, license, security and necessity. Do not bypass the common policy decision or expose administrative commands as MCP tools.

Before submitting changes to a security-sensitive operation, document the trust boundary, expected denial behavior, tests, and unverified assumptions. Real-tenant tests must be opt-in and use synthetic data. Report vulnerabilities privately, not in public issues.
