export function createReview(getBase) {
  const panel = document.querySelector("#review-panel");
  const scenario = document.querySelector("#review-scenario");
  const baseline = document.querySelector("#review-baseline");
  const output = document.querySelector("#review-output");
  const status = document.querySelector("#review-status");
  const grants = document.querySelector("#review-grants");
  let generation = 0;

  function clear() {
    generation++;
    output.textContent = "";
    grants.replaceChildren();
    status.textContent = "";
  }

  function table(headers, rows) {
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    for (const label of headers) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = label;
      head.append(cell);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      for (const value of row) tr.insertCell().textContent = value;
    }
    grants.append(table);
  }

  function render(result) {
    table(
      ["Role", "Resource", "Configured operations", "Extensions / constraints"],
      Object.entries(result.configured_grants).flatMap(([role, rules]) =>
        rules.map((rule) => [
          role,
          rule.resource,
          rule.operations.join(", "),
          JSON.stringify({
            extensions: rule.extensions,
            ...rule.constraints,
          }),
        ]),
      ),
    );
    table(
      ["Identity type", "Identifier", "Assigned roles"],
      Object.entries(result.assignments).flatMap(([kind, entries]) =>
        Object.entries(entries).map(([id, roles]) => [
          kind,
          id,
          roles.join(", "),
        ]),
      ),
    );
    const { configured_grants, assignments, ...details } = result;
    output.textContent = JSON.stringify(details, null, 2);
    status.textContent =
      "Offline analysis only. No native permissions verified.";
  }

  document.querySelector("#review-example").addEventListener("click", () => {
    const base = getBase();
    if (!base) return;
    const policy = JSON.parse(base.document);
    const google = policy.version === 2;
    const resource = Object.values(policy.resources)[0];
    const account = google ? policy.account_id : policy.tenant_id;
    const user = Object.keys(policy.assignments.users)[0];
    if (scenario.value && !window.confirm("Replace the scenario?")) return;
    scenario.value = JSON.stringify(
      {
        identity: {
          ...(google ? { provider: "google_drive" } : {}),
          tenant_id: account,
          user_id: user ?? (google ? account : ""),
          group_ids: null,
        },
        target: {
          ...(google ? { provider: "google_drive" } : {}),
          drive_id: resource?.drive_id ?? "",
          item_id: resource?.item_id ?? "",
          kind: resource?.kind ?? "file",
          name: "example.txt",
          ancestors: [],
          external: false,
          size_bytes: 0,
        },
        operation: "get_metadata",
      },
      null,
      2,
    );
    clear();
    status.textContent = "Example facts are hypothetical; edit before review.";
  });
  scenario.addEventListener("input", clear);
  baseline.addEventListener("change", clear);
  document.querySelector("#review-run").addEventListener("click", async () => {
    clear();
    const base = getBase();
    if (!base) return;
    const pending = generation;
    const file = baseline.files[0];
    try {
      if (file && file.size > 256 * 1024)
        throw new Error("Baseline too large.");
      const prior = file
        ? new TextDecoder("utf-8", { fatal: true }).decode(
            await file.arrayBuffer(),
          )
        : undefined;
      if (pending !== generation || getBase() !== base) return;
      const response = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({
          policy: base.document,
          ...(scenario.value.trim() ? { scenario: scenario.value } : {}),
          ...(prior !== undefined ? { baseline: prior } : {}),
        }),
      });
      const result = await response.json();
      if (pending !== generation || getBase() !== base) return;
      if (!response.ok) throw new Error(result.error);
      render(result);
    } catch (error) {
      if (pending === generation) status.textContent = error.message;
    }
  });

  return {
    invalidate() {
      clear();
      panel.hidden = true;
      scenario.value = "";
      baseline.value = "";
    },
    enable() {
      panel.hidden = false;
    },
  };
}
