import { writeFileSync } from "node:fs";
import { parsePolicy, PolicyConfigError } from "../dist/config.js";
import {
  assignedRoles,
  authorize,
  isGoogleSubject,
  isGuid,
} from "../dist/policy.js";
import { PLUGIN_DESCRIPTIONS, PLUGIN_NAMES } from "../dist/plugin-catalog.js";
import { loadPolicy, readConfig } from "../dist/yaml.js";

/** @param {object} result @returns {void} */
function simulation(result) {
  console.log(
    JSON.stringify(
      { simulation: true, native_permissions_verified: false, ...result },
      null,
      2,
    ),
  );
}

/** @param {string[]} args @returns {number} */
function main(args) {
  const [command, first, second] = args;
  if (command === "init" && args.length === 3) {
    if (!isGuid(first)) throw new Error("Invalid tenant UUID");
    const config = {
      version: 1,
      default: "deny",
      tenant_id: first,
      resources: {},
      roles: {},
      assignments: { users: {}, groups: {} },
    };
    parsePolicy(config);
    // Never overwrite an existing policy. Restrict permissions on POSIX systems.
    writeFileSync(second, `${JSON.stringify(config, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Created an empty deny-all policy.");
    return 0;
  }
  if (command === "init-google" && args.length === 3) {
    if (!isGoogleSubject(first)) throw new Error("Invalid Google account ID");
    const config = {
      version: 2,
      provider: "google_drive",
      default: "deny",
      account_id: first,
      resources: {},
      roles: {},
      assignments: { users: {}, groups: {} },
    };
    parsePolicy(config);
    writeFileSync(second, `${JSON.stringify(config, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Created an empty deny-all Google policy.");
    return 0;
  }
  if (command === "validate" && args.length === 2) {
    const policy = loadPolicy(first);
    console.log(
      policy.provider === "google_drive"
        ? "Policy valid (offline; native Google Drive permissions not checked)."
        : "Policy valid (offline; native SharePoint permissions not checked).",
    );
    return 0;
  }
  if (command === "plugins" && args.length === 2) {
    const policy = loadPolicy(first);
    simulation({
      plugins: PLUGIN_NAMES.map((name) => ({
        name,
        description: PLUGIN_DESCRIPTIONS[name],
        enabled: policy.plugins?.includes(name) ?? false,
        configured_rules: Object.values(policy.roles)
          .flat()
          .filter((rule) => rule.operations.includes(name)).length,
        writes: false,
      })),
    });
    return 0;
  }
  if (command === "doctor" && args.length === 2) {
    const policy = loadPolicy(first);
    const google = policy.provider === "google_drive";
    const warnings = [];
    if (!Object.keys(policy.resources).length)
      warnings.push("No configured resources.");
    if (
      !Object.keys(policy.assignments.users).length &&
      !Object.keys(policy.assignments.groups).length
    )
      warnings.push("No assigned identities.");
    if (!google && policy.restrictions?.sharing)
      warnings.push(
        "Microsoft sharing facts are not verified; sharing filters deny all.",
      );
    if (google)
      warnings.push(
        "Google is a local single-account pilot; remote OAuth is not implemented.",
      );
    simulation({
      provider: google ? "google_drive" : "microsoft",
      configuration_valid: true,
      configured_resources: Object.keys(policy.resources).length,
      configured_roles: Object.keys(policy.roles).length,
      enabled_plugins: policy.plugins ?? [],
      provider_writes_enabled: false,
      warnings,
    });
    return 0;
  }
  if (command === "explain" && args.length === 3) {
    const decision = authorize(loadPolicy(first), readConfig(second));
    simulation(decision);
    return decision.allowed ? 0 : 2;
  }
  if (command === "permissions" && args.length === 3) {
    const policy = loadPolicy(first);
    const roles = assignedRoles(policy, readConfig(second));
    if (roles === null) {
      simulation({ reason: "invalid_identity", configured_grants: [] });
      return 2;
    }
    simulation({
      ...(policy.restrictions ? { restrictions: policy.restrictions } : {}),
      ...(policy.plugins ? { enabled_plugins: policy.plugins } : {}),
      configured_grants: roles.map((role) => ({
        role,
        rules: policy.roles[role],
      })),
    });
    return 0;
  }
  console.error(
    "Usage: guard init TENANT_UUID NEW_POLICY | guard init-google ACCOUNT_ID NEW_POLICY | guard validate POLICY | guard explain POLICY REQUEST | guard permissions POLICY IDENTITY | guard plugins POLICY | guard doctor POLICY",
  );
  return 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  // Do not echo raw parser errors, filenames, or document values.
  console.error(
    error instanceof PolicyConfigError
      ? error.message
      : "Configuration or request rejected.",
  );
  process.exitCode = 1;
}
