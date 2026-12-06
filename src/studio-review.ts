import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { parsePolicy } from "./config.js";
import { assignedRoles, authorize, OPERATIONS, type Policy } from "./policy.js";
import { parseConfigText } from "./yaml.js";

const provider = z.enum(["microsoft", "google_drive"]);
const identity = z.strictObject({
  provider: provider.optional(),
  tenant_id: z.string(),
  user_id: z.string(),
  group_ids: z.array(z.string()).nullable(),
});
const target = z.strictObject({
  provider: provider.optional(),
  drive_id: z.string(),
  item_id: z.string(),
  kind: z.enum(["file", "folder"]),
  name: z.string(),
  ancestors: z.array(z.string()).max(24),
  ancestor_names: z.array(z.string()).max(24).optional(),
  mime_type: z.string().optional(),
  sharing: z.enum(["private", "shared"]).optional(),
  external: z.boolean(),
  size_bytes: z.number().optional(),
});
const scenario = z.strictObject({
  identity,
  target,
  operation: z.enum(OPERATIONS),
  row_count: z.number().optional(),
});
const input = z.strictObject({
  policy: z.string(),
  scenario: z.string().optional(),
  baseline: z.string().optional(),
});

function diagnostics(policy: Policy) {
  const warnings: string[] = [];
  if (!Object.keys(policy.resources).length)
    warnings.push("No configured resources.");
  if (!Object.keys(policy.roles).length) warnings.push("No configured roles.");
  const assigned = new Set([
    ...Object.values(policy.assignments.users).flat(),
    ...Object.values(policy.assignments.groups).flat(),
  ]);
  if (!assigned.size) warnings.push("No assigned identities.");
  for (const role of Object.keys(policy.roles)) {
    if (!assigned.has(role)) warnings.push(`Unassigned role: ${role}`);
  }
  if (policy.provider === "google_drive") {
    warnings.push("Google is a local single-account pilot.");
  } else if (policy.restrictions?.sharing) {
    warnings.push("Microsoft sharing facts are unknown in the live adapter.");
  }
  return warnings;
}

type Change = {
  path: string[];
  before?: unknown;
  after?: unknown;
};

/** Compare mappings structurally; preserve array order (including rule priority). */
export function compareDocuments(before: unknown, after: unknown): Change[] {
  const changes: Change[] = [];
  function mapping(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function visit(a: unknown, b: unknown, path: string[]) {
    if (isDeepStrictEqual(a, b)) return;
    if (mapping(a) && mapping(b)) {
      for (const key of [
        ...new Set([...Object.keys(a), ...Object.keys(b)]),
      ].sort()) {
        visit(
          Object.hasOwn(a, key) ? a[key] : undefined,
          Object.hasOwn(b, key) ? b[key] : undefined,
          [...path, key],
        );
      }
    } else {
      changes.push({
        path,
        ...(a !== undefined ? { before: a } : {}),
        ...(b !== undefined ? { after: b } : {}),
      });
    }
  }
  visit(before, after, []);
  return changes;
}

export function reviewStudioPolicy(text: string) {
  const request = input.parse(parseConfigText(text));
  const document = parseConfigText(request.policy);
  const policy = parsePolicy(document);
  let simulation: unknown;
  if (request.scenario !== undefined) {
    const s = scenario.parse(parseConfigText(request.scenario));
    // Reconstruct optional fields without explicit undefined for the core types.
    const { provider: ip, ...id } = s.identity;
    const {
      provider: tp,
      ancestor_names,
      mime_type,
      sharing,
      size_bytes,
      ...facts
    } = s.target;
    const subject = { ...id, ...(ip !== undefined ? { provider: ip } : {}) };
    const resource = {
      ...facts,
      ...(tp !== undefined ? { provider: tp } : {}),
      ...(ancestor_names !== undefined ? { ancestor_names } : {}),
      ...(mime_type !== undefined ? { mime_type } : {}),
      ...(sharing !== undefined ? { sharing } : {}),
      ...(size_bytes !== undefined ? { size_bytes } : {}),
    };
    simulation = {
      roles: assignedRoles(policy, subject),
      decision: authorize(policy, {
        identity: subject,
        target: resource,
        operation: s.operation,
        ...(s.row_count !== undefined ? { row_count: s.row_count } : {}),
      }),
    };
  }
  let changes: Change[] | undefined;
  if (request.baseline !== undefined) {
    const baseline = parseConfigText(request.baseline);
    parsePolicy(baseline);
    changes = compareDocuments(baseline, document);
  }
  return {
    native_permissions_verified: false,
    provider_writes_enabled: false,
    warnings: diagnostics(policy),
    configured_grants: policy.roles,
    assignments: policy.assignments,
    restrictions: policy.restrictions ?? {},
    enabled_plugins: policy.plugins ?? [],
    ...(simulation !== undefined ? { simulation } : {}),
    ...(changes !== undefined ? { changes } : {}),
  };
}
