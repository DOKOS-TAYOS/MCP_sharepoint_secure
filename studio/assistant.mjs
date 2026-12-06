export function createAssistant(getBase, applyDraft) {
  const panel = document.querySelector("#assistant-panel");
  const instruction = document.querySelector("#assistant-instruction");
  const consent = document.querySelector("#assistant-consent");
  const run = document.querySelector("#assistant-run");
  const apply = document.querySelector("#assistant-apply");
  const status = document.querySelector("#assistant-status");
  const output = document.querySelector("#assistant-output");
  let enabled = false;
  let generation = 0;
  let proposal = null;
  let pending = false;

  function controls() {
    panel.hidden = !enabled || !getBase();
    run.disabled = !consent.checked || pending || !instruction.value.trim();
    apply.disabled = !proposal;
  }

  function clear() {
    generation++;
    proposal = null;
    consent.checked = false;
    status.textContent = "";
    output.textContent = "";
    controls();
  }

  instruction.addEventListener("input", clear);
  consent.addEventListener("change", controls);
  run.addEventListener("click", async () => {
    const base = getBase();
    if (!enabled || !base || !consent.checked || pending) return;
    clear();
    const current = generation;
    pending = true;
    controls();
    status.textContent = "Waiting for local model...";
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({
          policy: base.document,
          instruction: instruction.value,
        }),
      });
      const result = await response.json();
      if (generation !== current || getBase() !== base) return;
      if (!response.ok) throw new Error(result.error);
      proposal = { base, document: result.document };
      output.textContent = JSON.stringify(
        {
          changes: result.changes,
          proposed_policy: JSON.parse(result.document),
        },
        null,
        2,
      );
      status.textContent =
        "Review every change, especially grants and restrictions. Valid syntax is not evidence of safe permissions.";
    } catch (error) {
      if (generation === current) status.textContent = error.message;
    } finally {
      pending = false;
      controls();
    }
  });
  apply.addEventListener("click", () => {
    if (!proposal || getBase() !== proposal.base) return;
    if (!window.confirm("Apply the reviewed proposal to the draft only?"))
      return;
    applyDraft(proposal.document);
  });

  return {
    configure(available) {
      enabled = available;
      controls();
    },
    invalidate() {
      instruction.value = "";
      clear();
    },
    enable: controls,
  };
}
