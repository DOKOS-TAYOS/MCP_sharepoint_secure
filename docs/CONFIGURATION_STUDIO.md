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
Edit the draft, validate it and download JSON. The canonical policy parser
checks the draft and the exported document; any edit invalidates export.
The original file is not overwritten. Use a separate deployment review before
replacing the server's policy. Native access is not checked.

See [configuration](CONFIGURATION.md), [Google Drive](GOOGLE_DRIVE.md) and
[the development plan](CONFIGURATION_STUDIO_PLAN.md). This first increment
does not yet include visual rule editing, CSV import, simulation, deployment
automation or AI. No real tenant acceptance is implied.

## Maintenance

`src/studio-main.ts` launches a loopback-only process.
`src/studio.ts` serves the fixed assets in `studio/` and calls the existing
parser and policy validator. `tests/studio.test.mjs` exercises the HTTP boundary.
Use the normal repository typecheck, lint, formatting and test commands.
