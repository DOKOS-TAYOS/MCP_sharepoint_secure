import { fields, proposeCsv } from "./csv-import.mjs";

export function createCsvImport(getBase, applyDraft) {
  const panel = document.querySelector("#csv-panel");
  const file = document.querySelector("#csv-file");
  const kind = document.querySelector("#csv-kind");
  const delimiter = document.querySelector("#csv-delimiter");
  const columns = document.querySelector("#csv-columns");
  const preview = document.querySelector("#csv-preview");
  const message = document.querySelector("#csv-status");
  const load = document.querySelector("#csv-load");
  const review = document.querySelector("#csv-review");
  const apply = document.querySelector("#csv-apply");
  let table = null;
  let proposal = null;
  let generation = 0;

  function clearPreview() {
    generation++;
    proposal = null;
    preview.textContent = "";
    apply.disabled = true;
  }

  function reset() {
    clearPreview();
    table = null;
    columns.replaceChildren();
    review.disabled = true;
    message.textContent = "Load a CSV after validating the base policy.";
  }

  function renderMapping() {
    clearPreview();
    columns.replaceChildren();
    if (!table) return;
    const schema = fields[kind.value];
    for (const name of [...schema.required, ...schema.optional]) {
      const label = document.createElement("label");
      label.textContent = schema.required.includes(name)
        ? `${name} (required)`
        : name;
      const select = document.createElement("select");
      select.dataset.field = name;
      select.append(new Option("Not mapped", ""));
      for (const [index, header] of table.headers.entries()) {
        select.append(new Option(header, String(index)));
      }
      const match = table.headers.indexOf(name);
      if (match !== -1) select.value = String(match);
      label.append(select);
      columns.append(label);
      select.addEventListener("change", clearPreview);
    }
    review.disabled = false;
  }

  kind.addEventListener("change", renderMapping);
  delimiter.addEventListener("change", reset);
  file.addEventListener("change", reset);

  load.addEventListener("click", async () => {
    reset();
    const base = getBase();
    const source = file.files[0];
    if (!base || !source || source.size > 256 * 1024) {
      message.textContent =
        "Validate the draft and select a CSV up to 256 KiB.";
      return;
    }
    const pending = generation;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await source.arrayBuffer(),
      );
      const endpoint =
        delimiter.value === ";" ? "/api/csv-semicolon" : "/api/csv";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: text,
      });
      const result = await response.json();
      if (pending !== generation) return;
      if (!response.ok) throw new Error(result.error);
      table = result;
      renderMapping();
      message.textContent = `${table.rows.length} data rows. Map the columns.`;
    } catch (error) {
      if (pending === generation) message.textContent = error.message;
    }
  });

  review.addEventListener("click", async () => {
    clearPreview();
    const base = getBase();
    if (!base || !table) return;
    const pending = generation;
    const mapping = Object.create(null);
    for (const select of columns.querySelectorAll("select")) {
      if (select.value !== "")
        mapping[select.dataset.field] = Number(select.value);
    }
    try {
      const { candidate, additions } = proposeCsv(
        JSON.parse(base.document),
        kind.value,
        table.rows,
        mapping,
      );
      const response = await fetch("/api/validate", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(candidate, null, 2),
      });
      const result = await response.json();
      if (pending !== generation || getBase() !== base) return;
      if (!response.ok) throw new Error(result.error);
      const reviewed = { additions };
      if (kind.value === "users" || kind.value === "groups") {
        const aliases = new Set(Object.values(additions).flat());
        reviewed.assigned_role_rules = Object.fromEntries(
          [...aliases].map((alias) => [alias, candidate.roles[alias]]),
        );
      }
      preview.textContent = JSON.stringify(reviewed, null, 2);
      proposal = { base, document: result.document };
      apply.disabled = false;
      message.textContent =
        "Review every addition. New assignments can expand configured access. Native permissions are not verified.";
    } catch (error) {
      if (pending === generation) message.textContent = error.message;
    }
  });

  apply.addEventListener("click", () => {
    if (!proposal || getBase() !== proposal.base) return;
    if (!window.confirm("Apply these additions to the policy draft?")) return;
    applyDraft(proposal.document);
  });

  return {
    invalidate() {
      reset();
      panel.hidden = !getBase();
      file.value = "";
    },
    enable() {
      panel.hidden = false;
    },
  };
}
