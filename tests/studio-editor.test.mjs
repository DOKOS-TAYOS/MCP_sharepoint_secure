import assert from "node:assert/strict";
import { test } from "node:test";
import { addEntry } from "../studio/editor.mjs";

test("visual entry creation never overwrites existing entries or prototypes", () => {
  const mapping = {};
  assert.equal(addEntry(mapping, "research", { allow: [] }), true);
  assert.equal(addEntry(mapping, "research", { allow: ["different"] }), false);
  assert.deepEqual(mapping.research, { allow: [] });
  for (const key of ["", "__proto__", "constructor", "prototype"]) {
    assert.equal(addEntry(mapping, key, {}), false);
  }
  assert.equal(Object.getPrototypeOf(mapping), Object.prototype);
});
