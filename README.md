# MCP SharePoint Secure

A policy-driven, self-hosted MCP server for Microsoft SharePoint, intended to give administrators deterministic control over what AI clients can access and modify.

**Development status: offline policy core only.** This repository does not yet expose an MCP endpoint, authenticate against Entra ID, contact SharePoint or write files to SharePoint. An allowed simulation is not an authorization from Microsoft. Do not deploy it as a production security boundary.

## Quick start (offline)

Requirements: Node.js 22.16 or later and npm. The TypeScript compiler is the only declared development dependency.

```sh
npm install
npm run build
npm test
npm run guard -- validate config/policy.example.json
npm run guard -- explain config/policy.example.json config/request.example.json
npm run guard -- permissions config/policy.example.json config/identity.example.json
```

The example contains fictional identifiers. `explain` reports whether one complete configured rule matches a simulated identity, target and operation. It never checks native SharePoint permissions. `permissions` lists configured grants, not effective access. `init` creates an empty deny-all configuration and will not replace an existing file:

```sh
npm run guard -- init 11111111-1111-1111-1111-111111111111 config/policy.local.json
```

Exit codes: `0` success/allowed, `1` invalid usage/configuration, `2` simulated denial or invalid identity. `npm install` has not been verified in the initial offline development environment; the build, tests and CLI were exercised with TypeScript 5.8.3 already installed. A lockfile is a prerequisite for the next integration phase.

## Design

The intended service is a single process with an MCP transport, verified individual Entra identity, one authorization decision point, bounded Graph operations and privacy-preserving audit events. Policies are administered outside the AI client. No generic Graph proxy or admin MCP tools are planned.

See [configuration](docs/CONFIGURATION.md), [architecture and next steps](docs/ARCHITECTURE.md), [security](docs/SECURITY.md), and [contributing](CONTRIBUTING.md). The project is independent and is not affiliated with Microsoft, OpenAI or Anthropic.

## License

MIT for original code. See [LICENSE](LICENSE) and [third-party provenance](THIRD_PARTY_LICENSES.md).
