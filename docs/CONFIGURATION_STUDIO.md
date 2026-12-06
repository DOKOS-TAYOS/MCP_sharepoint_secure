# Configuration Studio (development preview)

The Studio is an optional local policy editor, separate from the MCP runtime.
Install Node.js 22.16+ and locked dependencies, then run:

```sh
npm ci
npm run build
node dist/studio-main.js
```

Open the loopback URL printed in your terminal. Stop the process with Ctrl+C.
Use a trusted local machine and browser. Do not expose the port through a proxy
or container port mapping. Do not enter credentials; keep policies private.

Start from an empty deny-all draft or import a UTF-8 YAML/JSON policy.
Use the visual sections to edit identities, resources, role rules, assignments,
restrictions and installed plugins, or use the advanced YAML/JSON editor.
Imported policies must validate before visual editing; conversion to JSON
preserves configuration values, not YAML comments or formatting. Incomplete
visual drafts can be edited but cannot be exported until validated.
Removing a resource or role does not silently delete references to it.
Validate the draft and download JSON. The canonical policy parser
checks the draft and the exported document; any edit invalidates export.
The original file is not overwritten. Use a separate deployment review before
replacing the server's policy. Native access is not checked.

See [configuration](CONFIGURATION.md), [Google Drive](GOOGLE_DRIVE.md) and
[the development plan](CONFIGURATION_STUDIO_PLAN.md). This preview does not include automatic deployment or cloud AI. No real tenant acceptance is implied.

## Maintenance

`src/studio-main.ts` launches a loopback-only process.
`src/studio.ts` serves the fixed assets in `studio/` and calls the existing
parser and policy validator. `studio/editor.mjs` edits the file representation
using browser controls; it is not a second validator.
`tests/studio.test.mjs` exercises the HTTP boundary.
Use the normal repository typecheck, lint, formatting and test commands.

## CSV additions

Validate a base policy, then open Import CSV additions. Select a UTF-8 file
with a header, comma or semicolon delimiter, at most 500 data rows, 32 columns
and 256 KiB. Map each required field to a distinct column. Exact header matches
are preselected but can be changed.

- Resources: `alias`, `drive_id`, `item_id`, `kind`; optional `recursive`
  (true or false).
- Role rules: `alias`, `resource`, `operations`; optional `extensions`,
  `max_file_bytes`, `max_rows_per_call`, `columns`. Rows with the same new
  alias create one role with multiple distinct rules.
- User or group assignments: `id`, `roles`. Google group import is unsupported.

Use a vertical bar (`|`) to separate multiple operations, extensions, CSV
columns or role aliases in a cell. Leading and trailing whitespace is removed
from mapped values; a literal vertical bar in a list item is not supported
by this import format. Use the advanced editor for such values.

Import resources before roles, and roles before assignments. An existing
resource, role or identity entry is a conflict, not an update. Unknown
references and invalid IDs fail canonical validation. No email or name lookup
is performed. Review the exact additions and confirm before applying them to
the draft; validate again before export. This does not verify native access.

## Offline review

Validate the draft, then open the review panel. Run without a scenario to see
configured role rules, direct user and group assignments, restrictions, plugins
and diagnostic warnings. Configured grants are not effective permissions.

Prepare an example scenario from the first resource and direct user, or enter
a request JSON like [the fictional example](../config/request.example.json).
Review all hypothetical facts explicitly. Group IDs are simulated memberships;
null means unresolved. Ancestor IDs and names, sharing, MIME type and size
must be supplied when relevant. Microsoft sharing cannot be established by the
live adapter. The simulation calls the same authorization core as the CLI;
a positive decision does not imply native access, tool availability or write
support. No provider requests occur.

Optionally select a previous valid YAML/JSON policy. The structural comparison
reports changed values with paths, before and after, ignoring mapping order
but retaining list order. It is not a proof of permission equivalence or
expansion. The combined review request is limited to 256 KiB, so very large
policies must be compared separately outside the Studio.

## Deployment templates and external assistants

The template panel exports a fictional SharePoint Docker environment file,
a local Google Drive stdio client configuration or a portable external
assistant review guide. Templates never interpolate the current policy.
Replace placeholders on the deployment machine, keep real settings and
credentials outside version control, and follow the provider guides:

- [Microsoft deployment and live checks](CONFIGURATION.md#deploy-a-pilot).
- [Google Drive local pilot](GOOGLE_DRIVE.md).

The Studio does not ingest secret values, run deployment commands, register
applications or configure a client. Use the external assistant guide only
with synthetic or explicitly anonymized policies. Review returned proposals
locally, validate them and compare them to the previous policy before any
deployment. A template is not proof of client compatibility.

## Optional local assistant

The default Studio has no model connection. Start a trusted local
llama.cpp-compatible server with its OpenAI-style chat completion endpoint
bound to 127.0.0.1, then set both `STUDIO_LOCAL_AI_PORT` and
`STUDIO_LOCAL_AI_MODEL` in the environment before launching Studio. For example,
in PowerShell:

```powershell
$env:STUDIO_LOCAL_AI_PORT = "8080"
$env:STUDIO_LOCAL_AI_MODEL = "local-model"
node dist/studio-main.js
```

Use the actual model name reported by your local inference service. Studio
does not install a model, accept API keys, configure remote endpoints or
follow redirects. The model service must be trusted; it may retain requests
or have its own network access. The Studio adapter itself contacts only the
fixed IPv4 loopback endpoint. No cloud fallback is implemented.

After validating a policy, describe the intended change and consent to
sending the full draft and instruction. Requests are limited to one
concurrent call, 48 KiB of policy text, 4000 instruction characters, a
60-second timeout and 4096 requested completion tokens. A response must be
complete JSON, have no tool calls, preserve the provider identity and pass
the canonical validator. Invalid proposals are rejected without applying
anything. The model is not trusted to choose safe permissions or verify
IDs. Review the full proposal and structural diff; only an explicit
confirmation applies it to the draft. Validate again before export.
