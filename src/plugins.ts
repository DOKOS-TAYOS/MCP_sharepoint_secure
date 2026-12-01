import { z } from "zod";
import { appendCsv, inspectCsv } from "./csv-append.js";
import {
  PLUGIN_DESCRIPTIONS,
  type PluginName,
} from "./plugin-catalog.js";
import type { Constraints } from "./policy.js";

interface PluginInput {
  readonly rows?: readonly (readonly string[])[];
}

interface PluginResult {
  readonly [key: string]: number | boolean;
}

interface Plugin {
  readonly parameters: z.ZodType<PluginInput>;
  readonly execute: (
    bytes: Uint8Array,
    text: string,
    parameters: PluginInput,
    constraints: Constraints,
  ) => PluginResult;
}

const noParameters = z.strictObject({});
const rowParameters = z.strictObject({
  rows: z
    .array(z.array(z.string().max(16384)).min(1).max(128))
    .min(1)
    .max(1000),
});

/**
 * Trusted operations receive only authorized bytes, validated arguments and
 * the complete matching rule's limits. No provider, token or write capability.
 */
const registry: Readonly<Record<PluginName, Plugin>> = Object.freeze({
  text_statistics: {
    parameters: noParameters,
    execute: (bytes, text) => {
      let codePoints = 0;
      for (const _char of text) codePoints++;
      const breaks = text.match(/\r\n|\r|\n/g)?.length ?? 0;
      return {
        bytes: bytes.byteLength,
        code_points: codePoints,
        lines: breaks + (text && !/[\r\n]$/.test(text) ? 1 : 0),
      };
    },
  },
  validate_csv: {
    parameters: noParameters,
    execute: (bytes, _text, _parameters, constraints) => {
      if (!constraints.columns || !constraints.max_file_bytes)
        throw new Error("Missing CSV constraints.");
      const result = inspectCsv(
        bytes,
        constraints.columns,
        constraints.max_file_bytes,
      );
      return { valid: true, data_rows: result.data_rows };
    },
  },
  preview_append_csv: {
    parameters: rowParameters,
    execute: (bytes, _text, parameters, constraints) => {
      if (
        !parameters.rows ||
        !constraints.columns ||
        !constraints.max_rows_per_call ||
        !constraints.max_file_bytes
      )
        throw new Error("Missing append constraints.");
      const result = appendCsv(bytes, parameters.rows, {
        columns: constraints.columns,
        max_rows_per_call: constraints.max_rows_per_call,
        max_file_bytes: constraints.max_file_bytes,
      });
      return {
        written: false,
        rows_to_append: parameters.rows.length,
        original_bytes: bytes.byteLength,
        resulting_bytes: result.byteLength,
      };
    },
  },
});

export function pluginDescriptor(name: PluginName): {
  readonly description: string;
  readonly parameters: z.ZodType<PluginInput>;
  readonly execute: Plugin["execute"];
} {
  const plugin = registry[name];
  return Object.freeze({
    description: PLUGIN_DESCRIPTIONS[name],
    parameters: plugin.parameters,
    execute: plugin.execute,
  });
}
