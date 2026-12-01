# Custom operations

Both providers use the same registry of trusted, compiled-in operations. Plugins are disabled by default. They do not execute caller-supplied scripts, dynamically import files from configuration, or receive provider credentials. This release has no write-capable plugins.

## Enable and grant an operation

Add an explicit top-level list to the existing policy (version 1 Microsoft or version 2 Google):

```yaml
plugins: [text_statistics, validate_csv, preview_append_csv]
```

Each enabled plugin must also occur in an allowed rule for an assigned role. For example, assuming the resources reports and results are already defined:

```yaml
roles:
  researcher:
    allow:
      - resource: reports
        operations: [read, text_statistics]
        extensions: [txt, csv]
        constraints:
          max_file_bytes: 32768
      - resource: results
        operations: [read, validate_csv, preview_append_csv]
        extensions: [csv]
        constraints:
          columns: [date, experiment, result]
          max_file_bytes: 65536
          max_rows_per_call: 100
```

Use the complete [example policy](../config/policy.plugins.example.yaml). The preview rule must identify an exact file. Validation and statistics can apply to files in a recursive folder. All global restrictions and native provider access remain in force. A complete read grant and a complete plugin grant are independently required; no grant implies another. A disabled plugin is never registered, even if a stale role grant remains. Tools are advertised only to users with an assigned role containing the enabled operation; actual item scope is checked per call. Restart the server after changing the policy.

## Available operations

| Operation          | Inputs in parameters                 | Result                                                                                                                                                                        |
| ------------------ | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| text_statistics    | Empty object                         | Original UTF-8 byte length, decoded Unicode code point count (BOM excluded), logical line count. CRLF counts as one delimiter; trailing delimiter does not add an empty line. |
| validate_csv       | Empty object                         | valid: true and data_rows; requires the exact configured ordered header, well-formed UTF-8 and CSV, and formula-safe cells. Malformed files are rejected.                     |
| preview_append_csv | rows: array of ordered string arrays | written: false, rows_to_append, original_bytes, resulting_bytes; validates the original CSV and proposed rows and discards the candidate bytes.                               |

All tools take drive_id, item_id and a parameters object. For example:

```json
{
  "drive_id": "b!fictional-library-id",
  "item_id": "fictional-csv-id",
  "parameters": {
    "rows": [["2026-01-01", "synthetic", "ok"]]
  }
}
```

This is a fictional input for preview_append_csv, not a write request. Use the identifiers returned by the existing discovery tools. The same example works with Google identifiers after substituting them and configuring a Google policy. Plugin reads use the existing TXT/CSV restrictions and the service's 256 KiB content cap; the preview also caps final bytes at the smaller of the matched plugin limit and 256 KiB. Preview parameters permit at most 1000 rows, 128 columns and 16384 characters per cell before policy limits are applied. The HTTP transport also retains its 16 KiB request-body cap. No formula content, candidate bytes, file names or input arguments are included in audit records. A plugin error is returned as a generic unavailable/denied result.

## Administrator commands

```sh
npm run build
npm run guard -- validate config/policy.plugins.example.yaml
npm run guard -- plugins config/policy.plugins.example.yaml
npm run guard -- doctor config/policy.plugins.example.yaml
```

The plugin inventory shows installed names, enablement and rule counts. Doctor reports static configuration counts and known provider limitations. Both label native permissions as unverified. Use explain with a simulated plugin operation and, for preview, a validated hypothetical row_count. A simulated allow is not proof of actual provider access or valid content. The live Google and Microsoft checklists remain separate.

## Add a trusted operation

1. Add a unique operation name and a concise description to src/plugin-catalog.ts. The catalog is shared by the validator, policy and admin CLI. Review the existing operation semantics before changing them.
2. Add the parameter schema and typed handler to src/plugins.ts. Keep the handler deterministic and bounded; take only bytes, decoded text, parsed parameters and constraints. Never perform network requests, filesystem access, arbitrary evaluation or subprocess execution in a read-only handler. Return only the minimum required summary. The registry interface is not a security sandbox.
3. Define any new format/constraint requirements explicitly in src/config.ts and src/policy.ts. Do not rely on a tool description or a client's cooperation for authorization. If a capability needs different inputs, outputs or I/O, review the interface and trust boundary rather than exposing a generic callback. Future write plugins need a separate, verified conditional-write capability; do not extend this read-only API to perform mutations.
4. Add tests for disabled and unauthorized use, global denials, malformed inputs, size limits, provider failure, successful results and absence of unexpected upstream calls. Test both providers where applicable. Update this guide and the example, then run npm run typecheck, npm run lint, npm run format:check, npm test and npm audit --audit-level=moderate.

No external module loading or arbitrary script hooks are supported. This deliberate boundary keeps the first registry small and auditable. Deploy new reviewed operations by rebuilding the same service; enabling one does not require changes to the underlying storage provider adapter.
