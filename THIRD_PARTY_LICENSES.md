# Third-party provenance

Third-party packages are installed from npm with exact direct versions and a checked-in dependency lockfile. No upstream source files are copied into the repository.

| Runtime package             | License | Purpose                                                            |
| --------------------------- | ------- | ------------------------------------------------------------------ |
| `@modelcontextprotocol/sdk` | MIT     | MCP tool registration and Streamable HTTP.                         |
| `@azure/msal-node`          | MIT     | Microsoft Entra delegated On-Behalf-Of exchange.                   |
| `jose`                      | MIT     | JWT signature and claims validation.                               |
| `yaml`                      | ISC     | YAML 1.2 and JSON parsing with syntax tree checks.                 |
| `zod`                       | MIT     | MCP input and Graph response validation.                           |
| `csv-parse`                 | MIT     | Strict comma-separated records, including quoted multiline fields. |
| `csv-stringify`             | MIT     | Serialize new records without rewriting the existing byte prefix.  |

The CSV packages are part of the maintained [Node.js CSV project](https://csv.js.org/). Their synchronous APIs are used only by the bounded offline module. Both direct versions are locked and tested on the repository's Node.js versions.

Development packages include the Microsoft Graph types and Node types (MIT), TypeScript (Apache-2.0) and Biome (MIT OR Apache-2.0). Refer to `package-lock.json` for the package inventory and resolved versions. The installed packages retain their upstream license and notice files. The container also contains the Node.js and Debian base packages from the pinned official Node image.
