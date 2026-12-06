const draft = document.querySelector("#draft");
const status = document.querySelector("#status");
const download = document.querySelector("#export");
let revision = 0;
let validated = null;

function invalidate(message = "Not validated.") {
  revision += 1;
  validated = null;
  download.disabled = true;
  status.textContent = message;
}

function starter(google) {
  const identity = google
    ? { version: 2, provider: "google_drive", account_id: "" }
    : { version: 1, tenant_id: "" };
  draft.value = JSON.stringify(
    {
      ...identity,
      default: "deny",
      resources: {},
      roles: {},
      assignments: { users: {}, groups: {} },
    },
    null,
    2,
  );
  invalidate("Enter the provider identity, then validate.");
}

document.querySelector("#microsoft").addEventListener("click", () => {
  starter(false);
});
document.querySelector("#google").addEventListener("click", () => {
  starter(true);
});
draft.addEventListener("input", () => invalidate());

document.querySelector("#import").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  invalidate("Reading policy...");
  const pending = revision;
  try {
    if (file.size > 256 * 1024) throw new Error("Too large.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    if (revision !== pending) return;
    draft.value = text;
    invalidate("Imported. Review and validate before export.");
  } catch {
    if (revision === pending) invalidate("Cannot import this policy file.");
  }
});

document.querySelector("#validate").addEventListener("click", async () => {
  invalidate("Validating...");
  const pending = revision;
  const text = draft.value;
  try {
    const response = await fetch("/api/validate", {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: text,
    });
    const result = await response.json();
    if (revision !== pending || draft.value !== text) return;
    if (!response.ok) {
      invalidate(result.error ?? "Validation failed.");
      return;
    }
    validated = { text, document: result.document };
    download.disabled = false;
    status.textContent = `Valid offline: ${result.resources} resources, ${result.roles} roles. Native permissions not verified.`;
  } catch {
    if (revision === pending) invalidate("Validation unavailable.");
  }
});

download.addEventListener("click", () => {
  if (!validated || validated.text !== draft.value) return;
  const url = URL.createObjectURL(
    new Blob([validated.document], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "policy.json";
  link.click();
  URL.revokeObjectURL(url);
});

starter(false);
