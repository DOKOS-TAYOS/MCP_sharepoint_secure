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
[the development plan](CONFIGURATION_STUDIO_PLAN.md). This preview does not yet include simulation, deployment
automation or AI. No real tenant acceptance is implied.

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
