/** Closed catalog of trusted, compiled-in document operations. */
export const PLUGIN_NAMES = Object.freeze([
  "text_statistics",
  "validate_csv",
  "preview_append_csv",
] as const);

export type PluginName = (typeof PLUGIN_NAMES)[number];

export function isPluginName(value: unknown): value is PluginName {
  return (
    typeof value === "string" &&
    (PLUGIN_NAMES as readonly string[]).includes(value)
  );
}

export const PLUGIN_DESCRIPTIONS: Readonly<Record<PluginName, string>> =
  Object.freeze({
    text_statistics:
      "Count bytes, Unicode code points and lines in a TXT or CSV file.",
    validate_csv: "Check CSV syntax, configured columns and formula safety.",
    preview_append_csv:
      "Validate a proposed CSV append and report its size without writing.",
  });
