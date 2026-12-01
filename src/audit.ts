import type { PluginName } from "./plugin-catalog.js";

export type Tool =
  | PluginName
  | "list_resource_roots"
  | "list_files"
  | "search_files"
  | "get_metadata"
  | "read_file"
  | "search"
  | "fetch";

export type Outcome = "success" | "partial" | "rejected";
export type Audit = (tool: Tool, outcome: Outcome) => void;

export function createAudit(
  mode: string,
  write: (line: string) => void,
): Audit {
  if (mode !== "off" && mode !== "all" && mode !== "problems")
    throw new Error("Invalid AUDIT_MODE.");
  return (tool: Tool, outcome: Outcome): void => {
    if (mode === "off" || (mode === "problems" && outcome === "success"))
      return;
    write(
      JSON.stringify({
        event: "sharepoint_tool",
        time: new Date().toISOString(),
        tool,
        outcome,
      }),
    );
  };
}
