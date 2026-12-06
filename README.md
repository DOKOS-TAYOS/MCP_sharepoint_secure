# MCP SharePoint Secure

A policy-driven, self-hosted MCP server for read-only access to document stores, starting with Microsoft SharePoint and a local Google Drive pilot. An administrator chooses which resources each user can list, search, inspect or read.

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

Exit codes are `0` for success or a simulated allow, `1` for invalid usage or configuration, and `2` for a simulated denial or invalid identity. Both YAML and JSON policies use the same strict loader. Optional [global restrictions](docs/CONFIGURATION.md#global-restrictions-optional) narrow every role by resource, library, name/glob and file format. See the [complete restricted policy example](config/policy.restricted.example.yaml). Sharing restrictions fail closed until the provider supplies verified sharing facts.

## Run a pilot

The read-only service runs over Streamable HTTP at `/mcp`. Start with `list_resource_roots` to discover the configured roots you can access, then pass the returned IDs to `list_files`, `search_files`, `get_metadata` or `read_file`. The `search` and `fetch` tools follow OpenAI's MCP contract for ChatGPT deep research and company knowledge. They search filenames and retrieve small UTF-8 TXT or CSV documents. All tools use the local policy and delegated SharePoint access. [OpenAI MCP server guide](https://developers.openai.com/api/docs/mcp)

The [tool guide](docs/CONFIGURATION.md#use-the-read-tools) covers scan limits and the [audit settings](docs/CONFIGURATION.md#audit-logging) control which outcomes are logged. The [offline CSV append module](docs/ARCHITECTURE.md#offline-csv-append) produces replacement bytes in memory. SharePoint writes remain disabled.

Follow the [administrator setup and Docker deployment](docs/CONFIGURATION.md#deploy-a-pilot) to register the applications, grant access to a test site, configure the endpoint and run the live verification checklist.

## Google Drive local pilot

The [Google Drive setup](docs/GOOGLE_DRIVE.md) describes the separate single-account stdio entry point, read-only OAuth login and version 2 policy. It calls Google's official remote Drive MCP, not the Drive REST API. It is not a remote multi-user Google deployment and has not been validated with a live account.

## Custom operations and administration

Enable selected built-in plugins and grant them to specific roles/resources. The [plugin guide](docs/PLUGINS.md) explains statistics, CSV validation and append previews (no actual write), and how to add a trusted TypeScript operation. Use the complete [plugin policy example](config/policy.plugins.example.yaml).

```sh
npm run guard -- plugins config/policy.plugins.example.yaml
npm run guard -- doctor config/policy.plugins.example.yaml
```

These commands inspect local configuration only. Native permissions require the provider-specific live verification steps.

## Configuration Studio

The optional [local policy editor](docs/CONFIGURATION_STUDIO.md) imports YAML/JSON and CSV additions, edits policies visually, reviews configured grants and simulated decisions, and exports validated JSON without modifying the running service. Run `npm run build` and `node dist/studio-main.js`, then open the printed loopback URL. The interface includes system/light/dark appearance, contextual guidance, deployment templates and optional, disabled-by-default local and synthetic cloud AI review. The [completed development plan](docs/CONFIGURATION_STUDIO_PLAN.md) records automated acceptance and remaining live checks. No real provider or model compatibility is certified.

## Design

The single-process service uses the official MCP SDK, individual Entra identity, one policy engine, a bounded Graph adapter and minimal audit events. Administrators manage policy in a local file.

See the [configuration](docs/CONFIGURATION.md), [architecture](docs/ARCHITECTURE.md), [security](docs/SECURITY.md) and [contributing](CONTRIBUTING.md) guides. The project is independent and is not affiliated with Microsoft, OpenAI or Anthropic.

## License

MIT for original code. See [LICENSE](LICENSE) and [third-party provenance](THIRD_PARTY_LICENSES.md).
