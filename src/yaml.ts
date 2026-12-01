import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { isMap, isScalar, isSeq, parseAllDocuments } from "yaml";
import { parsePolicy, PolicyConfigError } from "./config.js";
import type { Policy } from "./policy.js";

const MAX_BYTES = 256 * 1024;
const MAX_NODES = 16_384;
const MAX_DEPTH = 24;

function invalid(): never {
  throw new PolicyConfigError("Invalid or oversized YAML/JSON document.");
}

export function parseConfigText(text: string): unknown {
  if (Buffer.byteLength(text) > MAX_BYTES) return invalid();
  try {
    const docs = parseAllDocuments(text, {
      version: "1.2",
      schema: "core",
      strict: true,
      uniqueKeys: true,
      merge: false,
    });
    const doc = docs[0];
    if (
      docs.length !== 1 ||
      !doc ||
      doc.errors.length ||
      doc.warnings.length ||
      (doc.directives?.yaml.explicit && doc.directives.yaml.version !== "1.2")
    )
      return invalid();
    let remaining = MAX_NODES;
    function inspect(node: unknown, depth: number): void {
      if (--remaining < 0 || depth > MAX_DEPTH) invalid();
      if (node === null) return;
      if (
        !(isMap(node) || isSeq(node) || isScalar(node)) ||
        node.tag ||
        node.anchor
      )
        invalid();
      if (isMap(node)) {
        for (const { key, value } of node.items) {
          if (
            !isScalar(key) ||
            typeof key.value !== "string" ||
            ["<<", "__proto__", "constructor", "prototype"].includes(key.value)
          )
            invalid();
          inspect(key, depth + 1);
          inspect(value, depth + 1);
        }
      } else if (isSeq(node)) {
        for (const item of node.items) inspect(item, depth + 1);
      }
    }
    inspect(doc.contents, 0);
    return doc.toJS({ maxAliasCount: 0 });
  } catch {
    return invalid();
  }
}

export function readConfig(path: string): unknown {
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) return invalid();
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset > MAX_BYTES) return invalid();
    return parseConfigText(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, offset),
      ),
    );
  } finally {
    closeSync(fd);
  }
}

export function loadPolicy(path: string): Policy {
  return parsePolicy(readConfig(path));
}
