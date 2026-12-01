import assert from "node:assert/strict";
import { test } from "node:test";
import { createAudit } from "../dist/audit.js";

test("audit modes emit only timestamp, tool and outcome as one JSON line per event", () => {
  for (const [mode, expected] of [
    ["all", ["success", "partial", "rejected"]],
    ["problems", ["partial", "rejected"]],
    ["off", []],
  ]) {
    const lines = [];
    const audit = createAudit(mode, (line) => lines.push(line));
    audit("fetch", "success");
    audit("search", "partial");
    audit("list_resource_roots", "rejected");
    const events = lines.map((line) => JSON.parse(line));
    assert.deepEqual(
      events.map(({ outcome }) => outcome),
      expected,
    );
    for (const event of events) {
      assert.deepEqual(Object.keys(event), [
        "event",
        "time",
        "tool",
        "outcome",
      ]);
      assert.equal(event.event, "sharepoint_tool");
      assert.equal(new Date(event.time).toISOString(), event.time);
    }
  }
  assert.throws(() => createAudit("verbose", () => {}), /Invalid AUDIT_MODE/);
});
