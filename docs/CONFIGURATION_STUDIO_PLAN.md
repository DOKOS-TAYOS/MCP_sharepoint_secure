# Configuration Studio development plan

## Objective

Provide an optional local-first browser-based administration tool for the existing MCP policy files. Administrators can edit, import, understand, validate and export configuration without needing an AI model or modifying the running MCP service.

## Architecture and boundaries

- Separate Node.js entry point, loopback only, ephemeral port, no MCP routes, no document-provider credentials or calls, no database, no deployment writes.
- Browser assets served locally; no CDN, telemetry, browser persistence or browser-to-external network requests. Optional inference uses a separately enabled, bounded server-side adapter. Validate Host and Origin, reject cross-origin requests, bound request sizes and deadlines, disable caching, and apply a restrictive CSP. Treat the local OS/browser session as trusted; this is not a shared or remote administration service.
- Reuse `parseConfigText`, `parsePolicy` and `authorize` and `assignedRoles`. The original file representation remains the editable draft; the normalized runtime policy is not a serialization format. No second authorization engine or independently maintained validation schema.
- Preserve deny-by-default, provider-specific identities, additive complete rules, global restrictions, plugin constraints, and read-only provider behavior. Never infer identities or native permissions. Microsoft sharing restrictions fail closed; Google remains a single-account local pilot.
- Export only validated policies; no automatic overwrite, reload, deployment or granting of native permissions. Never accept secrets into policy drafts. Keep exported files private.
- Use small typed server modules and native browser HTML/CSS/JS; add dependencies only for demonstrated need. Follow existing Node, Biome and CI checks on Windows/Linux.

## Increments and acceptance gates

| Increment | Scope                                                                                                           | Acceptance                                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | Offline local editor, deny-all starters for both providers, YAML/JSON import, canonical validation, JSON export | Valid examples round-trip; invalid/oversized input rejected; stale validation cannot authorize download; host/origin and HTTP denial tests; no new dependencies |
| 2         | Visual resource, role, assignment, restriction and plugin editors with contextual help and advanced raw editor  | All supported fields preserved; edits explicit; references and provider limitations validated by core                                                           |
| 3         | CSV import with column mapping and preview; duplicates/conflicts and permission expansion review                | No implicit merging or role escalation; malformed CSV and unknown IDs rejected or surfaced; deterministic preview                                               |
| 4         | Configured grants matrix, simulated allow/deny and diagnostics; structural diff from prior policy               | Same core decisions as CLI; hypothetical facts and native permission limitations labeled; explicit review                                                       |
| 5         | Deployment settings templates without credentials; portable instructions for external AI assistants             | No secret ingestion; documented provider prerequisites and safe examples; reviewable export                                                                     |
| 6         | Optional local inference (initially llama.cpp-compatible explicitly configured loopback endpoint)               | Off by default; bounded calls, structured draft proposals, no shell/filesystem/provider access, validated diff and human approval; no network fallback          |
| 7         | Optional cloud adapter with separate consent, preview/redaction, budget and no fallback                         | Synthetic tests; no implicit disclosure or spend; clear data boundary                                                                                           |
| 8         | Evaluate portable standalone HTML using the same validator if practical                                         | No schema duplication; otherwise retain local server                                                                                                            |

Each increment must be usable independently, reviewed against its security boundary and tested before integration. Provider live acceptance remains a separate prerequisite for using real tenant data. The Studio is not an authorization authority or a substitute for provider verification.

## Final development checkpoint

The eight planned increments are complete or evaluated. The local server remains
the supported distribution; standalone HTML is deferred to avoid duplicating
validation and security boundaries.

- [PR #2](https://github.com/DOKOS-TAYOS/MCP_sharepoint_secure/pull/2):
  implementation and automated offline acceptance integrated at `cceaffc4`.
- [PR #3](https://github.com/DOKOS-TAYOS/MCP_sharepoint_secure/pull/3):
  final interface polish integrated at `eae359fc`, including system/light/dark
  appearance, contextual guidance and responsive layout. The administrator
  accepted the visual result.
- [Main CI](https://github.com/DOKOS-TAYOS/MCP_sharepoint_secure/actions/runs/47712122280)
  passed on `eae359fc`: Linux, Windows, Docker, dependency audit and headless
  Chrome, including mocked local/cloud workflows and theme switching.

## Maintenance and remaining live acceptance

The planned Studio development is closed. Follow the
[operator guide](CONFIGURATION_STUDIO.md) for normal use and troubleshooting.
No live provider deployment or model compatibility has been certified.

1. Before deployment, complete the workstation acceptance checklist using
   fictional policies.
2. If using inference, verify the intended trusted local model or explicitly
   consent to a synthetic cloud request under a separately controlled budget.
3. Before accessing real documents, complete the provider and client live
   pilot checklists in [CONFIGURATION.md](CONFIGURATION.md) and
   [GOOGLE_DRIVE.md](GOOGLE_DRIVE.md). Keep redacted evidence separate from
   offline acceptance.

Reopen development only for concrete findings or justified requirements.
Do not add further adapters or standalone HTML without a demonstrated need.
