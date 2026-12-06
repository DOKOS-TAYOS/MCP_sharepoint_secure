# Configuration Studio development plan

## Objective

Provide an optional local-first browser-based administration tool for the existing MCP policy files. Administrators can edit, import, understand, validate and export configuration without needing an AI model or modifying the running MCP service.

## Architecture and boundaries

- Separate Node.js entry point, loopback only, ephemeral port, no MCP routes, no document-provider credentials or calls, no database, no deployment writes.
- Browser assets served locally; no CDN, telemetry, browser persistence or browser-to-external network requests. Optional inference uses a separately enabled, bounded server-side adapter. Validate Host and Origin, reject cross-origin requests, bound request sizes and deadlines, disable caching, and apply a restrictive CSP. Treat the local OS/browser session as trusted; this is not a shared or remote administration service.
- Reuse `parseConfigText`, `parsePolicy` and later `authorize` and `assignedRoles`. The original file representation remains the editable draft; the normalized runtime policy is not a serialization format. No second authorization engine or independently maintained validation schema.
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

## Status

Increments 1 and 2 passed Linux, Windows and container CI at commit `6b717aec`. Increment 3 passed all CI jobs at `385cfb99`. Increment 4 passed all CI jobs at `2c216e76`. Increment 5 passed CI at `9a82fbb2`. Increment 6 passed CI at `9dbcb8fd`. Increment 7 passed CI at `431cc9ff` with a separately enabled OpenAI adapter for synthetic review only. Increment 8 is evaluated: retain the local server rather than introduce a second validator or browser distribution. Added a headless browser smoke test. Both push and pull-request CI passed at `38875e11`, including the expanded local/cloud mock workflow. Live acceptance remains pending. See [the preview guide](CONFIGURATION_STUDIO.md). No live provider deployment or model compatibility has been certified.

## Integration checkpoint

The planned implementation and automated offline acceptance are complete at
`38875e11` (push run 47693405380, PR run 47693409532). Browser startup was
stabilized and tests now cover failed/incomplete assistant responses,
concurrent cloud requests, budget exhaustion and explicit consent. No real
model or provider credentials were used.

Remaining acceptance, in order:

1. Review the current PR checks and authorize integration into main.
2. On the intended administrator workstation, run the Studio using fictional
   policies, verify layout, controls, import/export and review results.
3. Optionally connect a trusted local model and test a small fictional
   proposal. Test cloud inference only with explicit consent and a separately
   controlled API budget.
4. Before real document access, perform the provider and client live pilot
   checklists in CONFIGURATION.md and GOOGLE_DRIVE.md. Record redacted
   pass/fail evidence separately from offline Studio acceptance.

Do not reopen the standalone HTML work or add additional adapters until a
specific acceptance finding or distribution requirement justifies it.
