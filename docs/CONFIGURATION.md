# Configuration and offline simulation

The current input is JSON, a subset of YAML 1.2. General YAML parsing and duplicate-key rejection are deliberately deferred until a maintained parser can be installed and verified. Do not use this interim JSON loader for production policy ingestion: `JSON.parse` accepts duplicate keys (last value wins). Use the fictional examples in `config/` only for local testing. Real policy files and identity examples containing organizational data must be kept outside the repository or in ignored `config/*.local.*` files.

`parsePolicy` in `src/config.ts` validates parsed data, rejects unknown keys, invalid references, unsupported operations and incompatible constraints, and produces an immutable policy. It is the current canonical schema; do not maintain a separate hand-written schema with different rules.

## Policy fields

| Field | Meaning |
| --- | --- |
| `version`, `default` | Must be `1` and `deny`. |
| `tenant_id` | Lowercase Entra tenant UUID. |
| `resources` | Mapping of administrator-defined aliases to drive ID, item ID, kind (`file` or `folder`), and optional `recursive` flag. |
| `roles` | Mapping of aliases to nonempty `allow` rule lists. |
| `assignments.users`, `assignments.groups` | Mapping of lowercase Entra object UUIDs to nonempty lists of existing roles. |

A resource is identified by the `(drive_id, item_id)` pair, not by a client-provided path. A file cannot be recursive. A folder defaults to nonrecursive (only that folder itself). With `recursive: true`, an item in the same drive is eligible only if its current verified ancestor IDs include the configured folder. A grant to an exact item ID follows that item within the same drive; administrators must decide whether that behavior is appropriate before deployment. Aliases use lowercase letters, digits, underscores and hyphens and start with a letter. Graph IDs use a conservative URL-safe alphabet in this initial version; verify it against actual identifiers before integration.

## Rule fields

| Field | Meaning |
| --- | --- |
| `resource` | Existing resource alias. |
| `operations` | Nonempty list: `list`, `search`, `get_metadata`, `read`, `append_csv`. No operation implies another. |
| `extensions` | Optional lowercase suffix allowlist for file metadata/list/search; mandatory for content operations. Folder names are not extension-filtered. |
| `constraints.max_file_bytes` | Mandatory for `read` and `append_csv`; 1 to 10 MiB. Applies to current file size, not yet the final append size. |
| `constraints.max_rows_per_call` | Mandatory for `append_csv`; 1 to 1000. |
| `constraints.columns` | Mandatory for `append_csv`; nonempty unique ordered column names. |

An append rule must target an exact file and have `extensions: ["csv"]`. The policy core checks the actual row count and returns the rule's column/size constraints for a future CSV implementation. It does not validate the CSV bytes or authorize any actual write. File names are checked against the last suffix case-insensitively; this does not prove file format.

Roles are additive. Each operation must satisfy one complete rule; constraints are never combined across rules. Matching roles are evaluated in sorted alias order and rules in configuration order. The first matching rule supplies downstream constraints; if later content validation fails, the operation must fail rather than relax constraints automatically. Omitting an identity assignment grants nothing. Unresolved group membership (`null`) contributes no group grants but preserves valid direct user assignments. Invalid group facts invalidate the identity.

## Administrator workflow

1. Run `guard init` to create an empty configuration, or copy the example to a private file.
2. Add resource aliases, roles and Entra object IDs. For now, enter stable Graph IDs manually; a future diagnostic command will assist resource discovery.
3. Run `guard validate` after every edit.
4. Test intended grants and denials with `guard explain`; the sample request contains hypothetical trusted facts.
5. Run `guard permissions` with a hypothetical identity to review configured grants. Neither command proves actual access to SharePoint.

For production, identity, resource metadata, ancestors, external-reference status and row count must be established by the authenticated server, never accepted as facts from MCP tool arguments. A list/search implementation must independently authorize the queried folder and every returned item, and avoid returning unauthorized names, counts, links or pagination metadata. Native permissions and enabled tool availability are additional mandatory gates.
