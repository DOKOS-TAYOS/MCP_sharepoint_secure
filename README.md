# MCP SharePoint Secure

A policy-driven, self-hosted MCP server for read-only access to Microsoft SharePoint. An administrator chooses which resources each user can list, search, inspect or read.

**Development status.** The read-only service is covered by mocked Entra and Graph integration tests. Live tenant and client verification are pending. Use synthetic data for pilot deployment.

## Quick start

Use Node.js 22.16 or later and npm.

```sh
npm ci
npm test
npm run guard -- validate config/policy.example.yaml
npm run guard -- explain config/policy.example.json config/request.example.json
npm run guard -- permissions config/policy.example.json config/identity.example.json
```

The example contains fictional identifiers. `explain` reports whether one complete configured rule matches a simulated identity, target and operation. It never checks native SharePoint permissions. `permissions` lists configured grants, not effective access. `init` creates an empty deny-all configuration and will not replace an existing file:

```sh
npm run guard -- init 11111111-1111-1111-1111-111111111111 config/policy.local.json
```

Exit codes are `0` for success or a simulated allow, `1` for invalid usage or configuration, and `2` for a simulated denial or invalid identity. Both YAML and JSON policies use the same strict loader.

## Run a pilot

The service provides `list_files`, `search_files`, `get_metadata` and `read_file` over Streamable HTTP at `/mcp`. Search matches filenames in authorized folders. Content reads support small UTF-8 TXT and CSV files. Each tool requires a local policy grant and delegated SharePoint access. SharePoint write operations are disabled.

Follow the [administrator setup and Docker deployment](docs/CONFIGURATION.md#deploy-a-pilot) to register the applications, grant access to a test site, configure the endpoint and run the live verification checklist.

## Design

The single-process service uses the official MCP SDK, individual Entra identity, one policy engine, a bounded Graph adapter and minimal audit events. Administrators manage policy in a local file.

See the [configuration](docs/CONFIGURATION.md), [architecture](docs/ARCHITECTURE.md), [security](docs/SECURITY.md) and [contributing](CONTRIBUTING.md) guides. The project is independent and is not affiliated with Microsoft, OpenAI or Anthropic.

## License

MIT for original code. See [LICENSE](LICENSE) and [third-party provenance](THIRD_PARTY_LICENSES.md).
