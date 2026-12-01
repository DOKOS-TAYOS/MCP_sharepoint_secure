import { readFileSync, writeFileSync } from "node:fs";
import { parsePolicy, PolicyConfigError } from "../dist/config.js";
import { assignedRoles, authorize, isGuid } from "../dist/policy.js";

/** @param {string} path @returns {unknown} */
function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** @param {object} result @returns {void} */
function simulation(result) {
  console.log(JSON.stringify({ simulation: true, native_permissions_verified: false, ...result }, null, 2));
}

/** @param {string[]} args @returns {number} */
function main(args) {
  const [command, first, second] = args;
  if (command === "init" && args.length === 3) {
    if (!isGuid(first)) throw new Error("Invalid tenant UUID");
    const config = { version: 1, default: "deny", tenant_id: first, resources: {}, roles: {}, assignments: { users: {}, groups: {} } };
    parsePolicy(config);
    // Never overwrite an existing policy. Restrict permissions on POSIX systems.
    writeFileSync(second, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log("Created an empty deny-all policy.");
    return 0;
  }
  if (command === "validate" && args.length === 2) {
    parsePolicy(readJson(first));
    console.log("Policy valid (offline; native SharePoint permissions not checked).");
    return 0;
  }
  if (command === "explain" && args.length === 3) {
    const decision = authorize(parsePolicy(readJson(first)), readJson(second));
    simulation(decision);
    return decision.allowed ? 0 : 2;
  }
  if (command === "permissions" && args.length === 3) {
    const policy = parsePolicy(readJson(first));
    const roles = assignedRoles(policy, readJson(second));
    if (roles === null) {
      simulation({ reason: "invalid_identity", configured_grants: [] });
      return 2;
    }
    simulation({ configured_grants: roles.map(role => ({ role, rules: policy.roles[role] })) });
    return 0;
  }
  console.error("Usage: guard init TENANT_UUID NEW_POLICY.json | guard validate POLICY.json | guard explain POLICY.json REQUEST.json | guard permissions POLICY.json IDENTITY.json");
  return 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  // Do not echo raw JSON parser errors, filenames, or document values.
  console.error(error instanceof PolicyConfigError ? error.message : error instanceof SyntaxError ? "Invalid JSON." : "Configuration or request rejected.");
  process.exitCode = 1;
}
