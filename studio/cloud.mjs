export function createCloudReview(getBase) {
  const panel = document.querySelector("#cloud-panel");
  const prepare = document.querySelector("#cloud-prepare");
  const source = document.querySelector("#cloud-source");
  const instruction = document.querySelector("#cloud-instruction");
  const consent = document.querySelector("#cloud-consent");
  const run = document.querySelector("#cloud-run");
  const status = document.querySelector("#cloud-status");
  const output = document.querySelector("#cloud-output");
  const model = document.querySelector("#cloud-model");
  let enabled = false;
  let remaining = 0;
  let modelName = "";
  let generation = 0;
  let pending = false;
  let synthetic = null;

  function controls() {
    panel.hidden = !enabled || !getBase();
    prepare.disabled = pending;
    run.disabled =
      pending ||
      remaining < 1 ||
      !synthetic ||
      !consent.checked ||
      !instruction.value.trim();
    model.textContent = `OpenAI API: ${modelName}. Remaining requests: ${remaining}.`;
  }

  function clearProposal() {
    generation++;
    consent.checked = false;
    output.textContent = "";
    status.textContent = "";
    controls();
  }

  function reset() {
    synthetic = null;
    source.value = "";
    instruction.value = "";
    clearProposal();
  }

  async function send(endpoint, body) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  prepare.addEventListener("click", async () => {
    const base = getBase();
    if (!enabled || !base || pending) return;
    reset();
    const current = generation;
    pending = true;
    controls();
    try {
      const result = await send("/api/synthetic", base.document);
      if (generation !== current || getBase() !== base) return;
      synthetic = result.document;
      source.value = synthetic;
      status.textContent =
        "Synthetic copy prepared locally. Review structural information and your instruction before sending.";
    } catch (error) {
      if (generation === current) status.textContent = error.message;
    } finally {
      pending = false;
      controls();
    }
  });

  instruction.addEventListener("input", clearProposal);
  consent.addEventListener("change", controls);
  run.addEventListener("click", async () => {
    const base = getBase();
    if (
      !enabled ||
      !base ||
      !synthetic ||
      !consent.checked ||
      pending ||
      remaining < 1
    )
      return;
    clearProposal();
    const current = generation;
    pending = true;
    controls();
    status.textContent = "Waiting for cloud proposal...";
    try {
      const result = await send(
        "/api/cloud",
        JSON.stringify({ policy: synthetic, instruction: instruction.value }),
      );
      remaining = result.remaining;
      if (generation !== current || getBase() !== base) return;
      output.textContent = JSON.stringify(
        {
          changes: result.changes,
          synthetic_proposal: JSON.parse(result.document),
        },
        null,
        2,
      );
      status.textContent = `Synthetic proposal only. Remaining requests: ${result.remaining}. Translate intended changes manually in the local draft.`;
    } catch (error) {
      if (generation === current) status.textContent = error.message;
    } finally {
      // A failed attempt can still consume the server-side budget.
      try {
        const response = await fetch("/api/catalog");
        if (!response.ok) throw new Error("Catalog unavailable.");
        const catalog = await response.json();
        remaining = catalog.cloud_remaining ?? 0;
      } catch {
        // Fail closed until the budget can be established on reload.
        remaining = 0;
      }
      pending = false;
      controls();
    }
  });

  return {
    configure(catalog) {
      enabled = catalog.cloud_assistant_enabled === true;
      if (enabled) {
        modelName = catalog.cloud_model;
        remaining = catalog.cloud_remaining ?? 0;
      }
      controls();
    },
    invalidate: reset,
    enable: controls,
  };
}
