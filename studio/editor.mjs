// The editor changes the file representation, not the normalized runtime policy.
// The server remains the sole authority for policy validation.
function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

const fieldHelp = {
  tenant_id: "Microsoft Entra tenant (directory) UUID, not a client ID.",
  account_id: "Stable Google account subject ID, not an email address.",
  drive_id: "Provider drive ID; use my-drive for the Google local pilot.",
  item_id: "Stable file or folder ID from the provider, not a path or URL.",
  Kind: "Select the actual provider item type.",
  Resource: "Choose an existing resource alias for this complete rule.",
  "New resource alias":
    "A unique local alias, e.g. reports. Start with a lowercase letter.",
  "New role alias":
    "A unique local alias, e.g. reader. Start with a lowercase letter.",
  "New identity ID":
    "Microsoft user/group object UUID or the Google account subject.",
  "Maximum file bytes":
    "Required for content operations. Positive integer; maximum 10485760 bytes.",
  "Maximum rows per call":
    "Required for CSV append/preview rules. Maximum 1000 rows.",
  "CSV columns (in order, one per line)":
    "Exact header names in their required order.",
  "Extensions (one per line, no dot)":
    "File types covered by the rule, e.g. txt or csv.",
  "Assigned role aliases (one per line)":
    "Each alias must already exist in Roles.",
  "Sharing default":
    "Global sharing restriction. Does not grant native access.",
  "Exception resource aliases (one per line)":
    "Existing resource aliases that override the sharing default.",
};
const restrictionHelp = {
  resources: "Filter by configured resource alias, e.g. reports.",
  drives: "Filter by stable provider drive ID.",
  names: "Filter by item name or a glob pattern, not a path.",
  extensions: "Filter by file extension without a leading dot.",
  mime_types: "Filter by MIME type, e.g. text/plain.",
};
const operationHelp = {
  list: "List authorized folder contents.",
  search: "Search within authorized resources.",
  get_metadata: "Read item metadata, not content.",
  read: "Read permitted file content under size and extension limits.",
  append_csv: "Configured operation only; runtime writes are disabled.",
};

function addHelp(wrapper, control, label) {
  const hint = Object.hasOwn(fieldHelp, label) ? fieldHelp[label] : undefined;
  if (!hint) return;
  const help = element("small", hint);
  help.className = "field-help";
  control.title = hint;
  wrapper.append(help);
}

function button(text, action) {
  const node = element("button", text);
  node.type = "button";
  if (text.startsWith("Remove")) node.className = "secondary danger";
  node.addEventListener("click", action);
  return node;
}

function field(parent, label, value, change, options) {
  const wrapper = element("label", label);
  const control = element(options ? "select" : "input");
  if (options) {
    for (const [key, title] of options) {
      const option = element("option", title);
      option.value = key;
      control.append(option);
    }
    if (!options.some(([key]) => key === value)) {
      const option = element("option", value || "Select...");
      option.value = value;
      control.append(option);
    }
  }
  control.value = value ?? "";
  control.autocomplete = "off";
  control.addEventListener("input", () => change(control.value));
  wrapper.append(control);
  addHelp(wrapper, control, label);
  parent.append(wrapper);
  return control;
}

function check(parent, label, checked, change, hint) {
  const wrapper = element("label");
  wrapper.className = "check";
  const input = element("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => change(input.checked));
  const description = element("span", label);
  if (hint) {
    wrapper.title = hint;
    const help = element("small", hint);
    help.className = "field-help";
    description.append(help);
  }
  wrapper.append(input, description);
  parent.append(wrapper);
}

function listField(parent, label, values, change) {
  const wrapper = element("label", label);
  const input = element("textarea");
  input.rows = 3;
  input.value = (values ?? []).join("\n");
  input.spellcheck = false;
  input.addEventListener("input", () => {
    change(input.value.split("\n").filter((line) => line.length > 0));
  });
  wrapper.append(input);
  addHelp(wrapper, input, label);
  parent.append(wrapper);
}

function group(parent, title) {
  const node = element("fieldset");
  node.append(element("legend", title));
  parent.append(node);
  return node;
}

function optional(object, key, value) {
  if (value === undefined || (Array.isArray(value) && !value.length)) {
    delete object[key];
  } else {
    object[key] = value;
  }
}

// Avoid inherited-property lookups and never replace an existing entry.
export function addEntry(mapping, key, value) {
  if (
    !key ||
    ["__proto__", "constructor", "prototype"].includes(key) ||
    Object.hasOwn(mapping, key)
  ) {
    return false;
  }
  Object.defineProperty(mapping, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  return true;
}

export function createEditor(root, catalog, onChange) {
  let policy;
  let section = "Identity";
  const sections = [
    "Identity",
    "Resources",
    "Roles",
    "Assignments",
    "Restrictions",
    "Plugins",
  ];
  const changed = () => onChange(policy);

  function redraw() {
    changed();
    render();
  }

  function addMapping(parent, mapping, label, makeValue) {
    const input = field(parent, label, "", () => {});
    const message = element("p");
    message.setAttribute("role", "status");
    parent.append(
      button("Add", () => {
        if (addEntry(mapping, input.value, makeValue())) redraw();
        else message.textContent = "Enter a new, nonempty identifier.";
      }),
      message,
    );
  }

  function remove(parent, mapping, key) {
    parent.append(
      button("Remove", () => {
        if (!window.confirm(`Remove ${key}? References are not removed.`))
          return;
        delete mapping[key];
        redraw();
      }),
    );
  }

  function identity(parent) {
    const google = policy.version === 2;
    const key = google ? "account_id" : "tenant_id";
    parent.append(
      element(
        "p",
        google ? "Google Drive (local pilot)" : "Microsoft SharePoint",
      ),
      element(
        "p",
        "Default policy: deny. Enter a stable provider identity, not an email address.",
      ),
    );
    field(parent, key, policy[key], (value) => {
      policy[key] = value;
      changed();
    });
  }

  function resources(parent) {
    parent.append(
      element(
        "p",
        "Resources use provider IDs, not paths. Recursive folders cover verified descendants.",
      ),
    );
    for (const [alias, resource] of Object.entries(policy.resources)) {
      const card = group(parent, alias);
      for (const key of ["drive_id", "item_id"]) {
        field(card, key, resource[key], (value) => {
          resource[key] = value;
          changed();
        });
      }
      field(
        card,
        "Kind",
        resource.kind,
        (value) => {
          resource.kind = value;
          changed();
        },
        [
          ["file", "File"],
          ["folder", "Folder"],
        ],
      );
      check(
        card,
        "Include descendants (folders only)",
        resource.recursive === true,
        (value) => {
          resource.recursive = value;
          changed();
        },
      );
      remove(card, policy.resources, alias);
    }
    addMapping(parent, policy.resources, "New resource alias", () => ({
      drive_id: "",
      item_id: "",
      kind: "folder",
    }));
  }

  // Empty configured lists are invalid, not equivalent to absent filters.
  function optionalList(parent, label, object, key, update) {
    const enabled = Object.hasOwn(object, key);
    check(parent, `Configure ${label}`, enabled, (value) => {
      if (
        !value &&
        !window.confirm(
          "Remove this filter? This may expand configured access.",
        )
      ) {
        render();
        return;
      }
      if (value) object[key] = [];
      else delete object[key];
      update();
      render();
    });
    if (enabled) {
      listField(parent, label, object[key], (values) => {
        object[key] = values;
        update();
      });
    }
  }

  function ruleEditor(parent, rule, index, rules) {
    const card = group(parent, `Rule ${index + 1}`);
    field(
      card,
      "Resource",
      rule.resource,
      (value) => {
        rule.resource = value;
        changed();
      },
      [
        ["", "Select resource"],
        ...Object.keys(policy.resources).map((key) => [key, key]),
      ],
    );
    const operations = group(card, "Operations (each granted explicitly)");
    for (const operation of catalog.operations) {
      check(
        operations,
        operation === "append_csv"
          ? "append_csv (runtime writes disabled)"
          : operation,
        rule.operations.includes(operation),
        (value) => {
          rule.operations = value
            ? [...rule.operations, operation]
            : rule.operations.filter((item) => item !== operation);
          changed();
        },
        operationHelp[operation] ??
          catalog.plugins.find((plugin) => plugin.name === operation)
            ?.description,
      );
    }
    optionalList(
      card,
      "Extensions (one per line, no dot)",
      rule,
      "extensions",
      changed,
    );
    const constraints = rule.constraints ?? {};
    const updateLimit = (key, value) => {
      optional(constraints, key, value);
      optional(
        rule,
        "constraints",
        Object.keys(constraints).length ? constraints : undefined,
      );
      changed();
    };
    for (const [key, label] of [
      ["max_file_bytes", "Maximum file bytes"],
      ["max_rows_per_call", "Maximum rows per call"],
    ]) {
      field(card, label, constraints[key], (value) => {
        updateLimit(key, value === "" ? undefined : Number(value));
      });
    }
    listField(
      card,
      "CSV columns (in order, one per line)",
      constraints.columns,
      (values) => {
        updateLimit("columns", values);
      },
    );
    card.append(
      button("Remove rule", () => {
        if (!window.confirm("Remove this rule?")) return;
        rules.splice(index, 1);
        redraw();
      }),
    );
  }

  function roles(parent) {
    parent.append(
      element(
        "p",
        "Each operation must match one complete rule. Roles are additive. Content operations require extension and size constraints.",
      ),
    );
    for (const [alias, role] of Object.entries(policy.roles)) {
      const card = group(parent, alias);
      for (const [index, rule] of role.allow.entries()) {
        ruleEditor(card, rule, index, role.allow);
      }
      card.append(
        button("Add rule", () => {
          role.allow.push({ resource: "", operations: [] });
          redraw();
        }),
      );
      remove(card, policy.roles, alias);
    }
    addMapping(parent, policy.roles, "New role alias", () => ({ allow: [] }));
  }

  function assignments(parent) {
    parent.append(
      element(
        "p",
        "Assign existing roles to stable user or group identifiers. Google groups are not supported.",
      ),
    );
    const available = element("details");
    available.append(
      element("summary", "Available role aliases"),
      element("p", Object.keys(policy.roles).join(", ") || "No roles yet."),
    );
    parent.append(available);
    for (const kind of ["users", "groups"]) {
      const card = group(parent, kind);
      const mapping = policy.assignments[kind];
      for (const [id, assigned] of Object.entries(mapping)) {
        const entry = group(card, id);
        listField(
          entry,
          "Assigned role aliases (one per line)",
          assigned,
          (values) => {
            mapping[id] = values;
            changed();
          },
        );
        remove(entry, mapping, id);
      }
      if (!(policy.version === 2 && kind === "groups")) {
        addMapping(card, mapping, "New identity ID", () => []);
      }
    }
  }

  function restrictions(parent) {
    parent.append(
      element(
        "p",
        "Global filters narrow all grants. Allow lists limit matching items; deny lists exclude them and take priority. Neither creates a grant. Clear a list to edit it, or explicitly remove the filter to change its scope.",
      ),
    );
    const restrictions = policy.restrictions ?? {};
    function update(key, value) {
      optional(restrictions, key, value);
      optional(
        policy,
        "restrictions",
        Object.keys(restrictions).length ? restrictions : undefined,
      );
      changed();
    }
    for (const key of [
      "resources",
      "drives",
      "names",
      "extensions",
      "mime_types",
    ]) {
      const card = group(parent, key);
      card.append(element("p", restrictionHelp[key]));
      const selection = restrictions[key] ?? {};
      const filters =
        key === "names"
          ? ["allow", "deny", "allow_glob", "deny_glob"]
          : ["allow", "deny"];
      for (const filter of filters) {
        optionalList(
          card,
          `${filter} (one per line)`,
          selection,
          filter,
          () => {
            update(key, Object.keys(selection).length ? selection : undefined);
          },
        );
      }
    }
    const card = group(parent, "Sharing");
    card.append(
      element(
        "p",
        "Microsoft sharing facts are not verified; enabling this filter denies access. Google uses verified provider facts.",
      ),
    );
    field(
      card,
      "Sharing default",
      restrictions.sharing?.default ?? "",
      (value) => {
        update(
          "sharing",
          value ? { ...restrictions.sharing, default: value } : undefined,
        );
        render();
      },
      [
        ["", "Not configured"],
        ["deny", "Deny shared resources"],
        ["allow", "Allow shared resources (subject to grants)"],
      ],
    );
    if (restrictions.sharing) {
      const sharing = restrictions.sharing;
      optionalList(
        card,
        "Exception resource aliases (one per line)",
        sharing,
        "exceptions",
        () => update("sharing", sharing),
      );
    }
  }

  function plugins(parent) {
    parent.append(
      element(
        "p",
        "Installed plugins are disabled by default. Each enabled plugin also needs its own role grant and a read grant.",
      ),
    );
    for (const plugin of catalog.plugins) {
      check(
        parent,
        `${plugin.name}: ${plugin.description}`,
        policy.plugins?.includes(plugin.name) ?? false,
        (value) => {
          const current = policy.plugins ?? [];
          optional(
            policy,
            "plugins",
            value
              ? [...current, plugin.name]
              : current.filter((name) => name !== plugin.name),
          );
          changed();
        },
      );
    }
  }

  const views = {
    Identity: identity,
    Resources: resources,
    Roles: roles,
    Assignments: assignments,
    Restrictions: restrictions,
    Plugins: plugins,
  };
  function render() {
    root.replaceChildren();
    const nav = element("div");
    nav.className = "section-nav";
    nav.setAttribute("role", "group");
    nav.setAttribute("aria-label", "Configuration section");
    for (const [index, name] of sections.entries()) {
      const item = button(name, () => {
        section = name;
        render();
        root.querySelector(`#section-${name}`).focus();
      });
      item.id = `section-${name}`;
      item.setAttribute("aria-pressed", String(section === name));
      const number = element("span", String(index + 1).padStart(2, "0"));
      number.className = "step-index";
      number.setAttribute("aria-hidden", "true");
      item.prepend(number);
      nav.append(item);
    }
    root.append(nav);
    const panel = group(root, section);
    panel.className = "section-panel";
    views[section](panel);
  }

  return {
    load(document) {
      policy = document;
      render();
    },
  };
}
