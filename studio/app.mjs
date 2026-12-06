import { createAssistant } from "./assistant.mjs";
import { createCloudReview } from "./cloud.mjs";
import { createCsvImport } from "./csv.mjs";
import { createEditor } from "./editor.mjs";
import { createReview } from "./review.mjs";
import { createTemplates } from "./templates.mjs";

const draft = document.querySelector("#draft");
const status = document.querySelector("#status");
const download = document.querySelector("#export");
const visual = document.querySelector("#visual");
const openVisual = document.querySelector("#visual-open");
const raw = document.querySelector("#raw");
const theme = document.querySelector("#theme");
const toolsGate = document.querySelector("#tools-gate");
const aiAvailability = document.querySelector("#ai-availability");

theme.addEventListener("change", () => {
  // Appearance is session-only and independent of the policy draft.
  document.documentElement.dataset.theme = theme.value;
});
let revision = 0;
let validated = null;
let editor = null;
let initial = null;
const review = createReview(() => validated);
const cloud = createCloudReview(() => validated);
const assistant = createAssistant(
  () => validated,
  (document) => {
    initial = JSON.parse(document);
    draft.value = document;
    invalidate("Assistant proposal applied. Validate again before export.");
    showVisual(initial);
  },
);
const csv = createCsvImport(
  () => validated,
  (document) => {
    initial = JSON.parse(document);
    draft.value = document;
    invalidate("CSV additions applied. Validate again before export.");
    showVisual(initial);
  },
);

function invalidate(message = "Not validated.", state = "draft") {
  revision += 1;
  validated = null;
  csv.invalidate();
  review.invalidate();
  assistant.invalidate();
  cloud.invalidate();
  download.disabled = true;
  openVisual.disabled = !editor || !initial;
  status.textContent = message;
  status.dataset.state = state;
  toolsGate.hidden = false;
}

function hideVisual() {
  visual.hidden = true;
  openVisual.hidden = false;
  raw.open = true;
}

function showVisual(document) {
  if (!editor) return;
  editor.load(document);
  visual.hidden = false;
  openVisual.hidden = true;
  raw.open = false;
}

function starter(google) {
  const identity = google
    ? { version: 2, provider: "google_drive", account_id: "" }
    : { version: 1, tenant_id: "" };
  initial = {
    ...identity,
    default: "deny",
    resources: {},
    roles: {},
    assignments: { users: {}, groups: {} },
  };
  draft.value = JSON.stringify(initial, null, 2);
  invalidate("Enter the provider identity, then validate.");
  showVisual(initial);
}

function replaceDraft(google) {
  if (draft.value && !window.confirm("Replace the current policy draft?"))
    return;
  starter(google);
}

document.querySelector("#microsoft").addEventListener("click", () => {
  replaceDraft(false);
});
document.querySelector("#google").addEventListener("click", () => {
  replaceDraft(true);
});
draft.addEventListener("input", () => {
  initial = null;
  hideVisual();
  invalidate();
});

document.querySelector("#import").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (draft.value && !window.confirm("Replace the current policy draft?"))
    return;
  initial = null;
  hideVisual();
  invalidate("Reading policy...", "pending");
  const pending = revision;
  try {
    if (file.size > 256 * 1024) throw new Error("Too large.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    if (revision !== pending) return;
    draft.value = text;
    invalidate("Imported. Validate to open the visual editor.");
  } catch {
    if (revision === pending)
      invalidate("Cannot import this policy file.", "error");
  }
});

document.querySelector("#validate").addEventListener("click", async () => {
  invalidate("Validating...", "pending");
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
      invalidate(result.error ?? "Validation failed.", "error");
      return;
    }
    validated = { text, document: result.document };
    download.disabled = false;
    csv.enable();
    review.enable();
    assistant.enable();
    cloud.enable();
    openVisual.disabled = !editor;
    status.dataset.state = "valid";
    toolsGate.hidden = true;
    status.textContent = `Valid offline: ${result.resources} resources, ${result.roles} roles. Native permissions not verified.`;
  } catch {
    if (revision === pending) invalidate("Validation unavailable.", "error");
  }
});

openVisual.addEventListener("click", () => {
  const document = validated ? JSON.parse(validated.document) : initial;
  if (!document) return;
  initial = document;
  draft.value = JSON.stringify(document, null, 2);
  invalidate("Review the visual draft, then validate before export.");
  showVisual(document);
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

createTemplates();
starter(false);
try {
  const response = await fetch("/api/catalog");
  if (!response.ok) throw new Error("Catalog unavailable.");
  const catalog = await response.json();
  assistant.configure(catalog.local_assistant_enabled === true);
  aiAvailability.textContent = `Local model: ${catalog.local_assistant_enabled ? "enabled" : "off"}. Cloud review: ${catalog.cloud_assistant_enabled ? "enabled" : "off"}.`;
  cloud.configure(catalog);
  editor = createEditor(visual, catalog, (document) => {
    initial = document;
    draft.value = JSON.stringify(document, null, 2);
    invalidate();
  });
  openVisual.disabled = !initial && !validated;
  if (initial) showVisual(initial);
} catch {
  aiAvailability.textContent =
    "Adapter status unavailable. Use the advanced editor.";
  // The advanced editor remains usable even if the visual catalog fails.
}
