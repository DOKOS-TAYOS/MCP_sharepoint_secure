# Contributing

Use Node.js 22.16+ and install locked dependencies with `npm ci`. Run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` and `npm audit --audit-level=moderate`. The tests use loopback HTTP and mocked Entra and Graph responses. They require no tenant credentials. Keep changes small, typed and readable, document security assumptions, add denial tests for every new capability and keep real tenant metadata and secrets out of fixtures. Review any added dependency for maintenance, license, security and necessity. Route authorization through the common policy decision and keep administration separate from the MCP runtime (local CLI or Configuration Studio).

Before submitting changes to a security-sensitive operation, document the trust boundary, expected denial behavior, tests, and unverified assumptions. Real-tenant tests must be opt-in and use synthetic data. Report vulnerabilities privately, not in public issues.
