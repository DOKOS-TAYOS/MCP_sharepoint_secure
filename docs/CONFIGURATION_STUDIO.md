# Configuration Studio

The Studio is an optional local policy editor, separate from the MCP runtime.
Install Node.js 22.16+ and locked dependencies, then run:

```sh
npm ci
npm run build
node dist/studio-main.js
```

Open the loopback URL printed in your terminal. Stop the process with Ctrl+C.
The appearance selector follows the system theme by default and offers light
and dark overrides for the current page session. No preferences or policies
are persisted in browser storage. Use the numbered configuration navigation,
field hints, and setup guidance; the validation toolbar stays visible on wide
screens.
Use a trusted local machine and browser. Do not expose the port through a proxy
or container port mapping. Do not enter credentials; keep policies private.

Start from an empty deny-all draft or import a UTF-8 YAML/JSON policy.
Use the visual sections to edit identities, resources, role rules, assignments,
restrictions and installed plugins, or use the advanced YAML/JSON editor.
Imported policies must validate before visual editing; conversion to JSON
preserves configuration values, not YAML comments or formatting. Incomplete
visual drafts can be edited but cannot be exported until validated.
Removing a resource or role does not silently delete references to it.
Clearing a configured filter list leaves an invalid empty list. Explicitly
remove the filter, with confirmation, if you intend to change its scope.
Validate the draft and download JSON. The canonical policy parser
checks the draft and the exported document; any edit invalidates export.
The original file is not overwritten. Use a separate deployment review before
replacing the server's policy. Native access is not checked.

See [configuration](CONFIGURATION.md), [Google Drive](GOOGLE_DRIVE.md) and
[the completed development plan](CONFIGURATION_STUDIO_PLAN.md). Studio does
not include automatic deployment. No real tenant acceptance is implied.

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

## Optional cloud assistant (synthetic data only)

The OpenAI Responses API adapter is separately disabled by default. To
enable it, set `STUDIO_CLOUD_AI_MODEL`, `STUDIO_CLOUD_AI_KEY` and
`STUDIO_CLOUD_AI_REQUEST_LIMIT` (1 to 10 attempts per Studio process).
Use an appropriate project API key in the process environment, never the
browser, a committed file or the policy. Configure provider-side spending
controls independently. No calls are made until an explicit reviewed request.
The fixed HTTPS endpoint is `https://api.openai.com/v1/responses` with
`store: false`, no tools, no retries, no redirects and no local/cloud fallback.
Provider retention rules still apply. See the [API reference](https://developers.openai.com/api/reference/resources/responses/methods/create).

The cloud panel generates a separate synthetic structure from the validated
policy. It replaces tenant/account and object IDs, resource/role aliases,
custom extensions, MIME types, names, globs and column names. It preserves
the structural grants, constraints and operations, which may themselves be
sensitive. This transformation is not proof of anonymization or equivalent
authorization; do not send a structure that is confidential. The preview
contains the exact synthetic policy data and the instruction is reviewed
separately. Do not enter real names, IDs, secrets or business information
in the instruction. No original-to-synthetic mapping is transmitted.
Only the generated synthetic representation is accepted by the cloud route.

Each attempt consumes one of the configured request slots even if it fails.
Input policy is limited to 24 KiB, instruction to 4000 characters, output
to 4096 requested tokens and timeout to 60 seconds. This is a request and
token bound, not a monetary cap; actual cost depends on the selected model
and provider pricing. Restarting Studio resets the attempt count.
Responses are validated and displayed with a structural diff. They are
never applied to the real draft: translate intended changes manually and
review locally. Live cloud compatibility has not been tested with a real key.

## Browser verification and portable HTML decision

Linux CI runs a headless Chrome smoke test using only Node's built-in
WebSocket and the installed browser, without adding dependencies. It covers
visual editing, validation invalidation, CSV review and confirmation,
simulation, mocked local and cloud proposals, consent, request-budget
exhaustion, template availability, theme switching and narrow-screen layout. Run
`node --test scripts/studio-browser.mjs` after building; set `CHROME_BIN` if
the browser executable is not named google-chrome. Use synthetic data only.

The local Node server remains the supported distribution. A standalone HTML
would require a browser bundle of the strict YAML parser and shared policy
core, separation of Node filesystem and Buffer helpers, a browser CSV build,
and a separate transport/security design for AI requests. Maintaining an
independent schema or embedding credentials in HTML would undermine the
project's security boundary. Do not introduce a second implementation.
Revisit a portable offline-only bundle if a concrete distribution need
justifies the added build and acceptance burden.

## First workstation acceptance

Use the repository's fictional `config/policy.example.yaml` and
`config/policy.google.example.yaml` files. No credentials or model service
are needed for this check.

1. Import an example, validate it, inspect each visual section and export
   JSON. Import that export again and compare it to the original policy.
2. Edit a resource or role, confirm export is disabled until revalidated,
   and verify an invalid reference prevents export.
3. Import a small fictional CSV, inspect the preview, cancel and confirm
   that the draft did not change. Repeat with explicit approval.
4. Run offline review and a hypothetical allow and deny scenario. Inspect
   the rule and reason, not just the decision.
5. Check the deployment templates and the layout at your normal window
   size. Optional model checks follow the separate assistant instructions
   above.

Report any unexpected result with the commit, browser and OS, using
fictional configuration only. Do not send actual policies or credentials.
