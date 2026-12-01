/** Provider-neutral, additive restrictions. A match never grants access. */
export interface RestrictionFacts {
  readonly drive_id: string;
  readonly name: string;
  readonly kind: "file" | "folder";
  readonly ancestors: readonly string[];
  readonly ancestor_names?: readonly string[];
  readonly mime_type?: string;
  /** Verified sharing of the target and its ancestry, not an assumed default. */
  readonly sharing?: "private" | "shared";
}

export interface Selection {
  readonly allow?: readonly string[];
  readonly deny?: readonly string[];
}

export interface NameSelection extends Selection {
  readonly allow_glob?: readonly string[];
  readonly deny_glob?: readonly string[];
}

export interface Restrictions {
  readonly resources?: Selection;
  readonly drives?: Selection;
  readonly names?: NameSelection;
  readonly extensions?: Selection;
  readonly mime_types?: Selection;
  readonly sharing?: {
    readonly default: "allow" | "deny";
    readonly exceptions?: readonly string[];
  };
}

export type RestrictionReason =
  | "restricted_resource"
  | "restricted_name"
  | "restricted_format"
  | "restricted_sharing"
  | "unknown_resource_facts";

export const MAX_FILTER_VALUES = 64;
const MAX_NAME = 255;

function normalized(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

export function isFilterName(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_NAME ||
    normalized(value).length > MAX_NAME
  )
    return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject unsafe text in name selectors and facts.
  return !/[\u0000-\u001f\u007f-\u009f\p{Surrogate}]/u.test(value);
}

export function isMimeType(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 127 &&
    /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(value)
  );
}

/** Only * and ? are special; bounded greedy matching, without RegExp. */
function glob(pattern: string, name: string): boolean {
  const tokens = Array.from(normalized(pattern));
  const chars = Array.from(normalized(name));
  let p = 0;
  let n = 0;
  let star = -1;
  let restart = 0;
  while (n < chars.length) {
    if (tokens[p] === "*") {
      star = p++;
      restart = n;
    } else if (tokens[p] === "?" || tokens[p] === chars[n]) {
      p++;
      n++;
    } else if (star >= 0) {
      p = star + 1;
      n = ++restart;
    } else {
      return false;
    }
  }
  while (tokens[p] === "*") p++;
  return p === tokens.length;
}

function selected(
  selection: Selection | undefined,
  match: (value: string) => boolean,
): boolean {
  return (
    !selection?.deny?.some(match) &&
    (!selection?.allow || selection.allow.some(match))
  );
}

function nameMatches(
  name: string,
  exact?: readonly string[],
  patterns?: readonly string[],
): boolean {
  return (
    (exact?.some((value) => normalized(value) === normalized(name)) ?? false) ||
    (patterns?.some((pattern) => glob(pattern, name)) ?? false)
  );
}

/** Call only with adapter-verified facts. Missing required evidence denies. */
export function restrictionReason(
  restrictions: Restrictions | undefined,
  target: RestrictionFacts,
  extension: string | undefined,
  inResource: (alias: string) => boolean,
): RestrictionReason | undefined {
  if (!restrictions) return undefined;
  if (
    !selected(restrictions.resources, inResource) ||
    !selected(restrictions.drives, (value) => value === target.drive_id)
  )
    return "restricted_resource";

  const names = restrictions.names;
  if (names) {
    if (!isFilterName(target.name)) return "unknown_resource_facts";
    if (names.deny || names.deny_glob) {
      const parents = target.ancestor_names;
      if (
        !Array.isArray(parents) ||
        parents.length !== target.ancestors.length ||
        parents.length > 24 ||
        !Array.from(parents).every(isFilterName)
      )
        return "unknown_resource_facts";
      if (
        [target.name, ...parents].some((name) =>
          nameMatches(name, names.deny, names.deny_glob),
        )
      )
        return "restricted_name";
    }
    if (
      (names.allow || names.allow_glob) &&
      !nameMatches(target.name, names.allow, names.allow_glob)
    )
      return "restricted_name";
  }

  if (target.kind === "file") {
    if (
      !selected(restrictions.extensions, (value) => value === extension)
    )
      return "restricted_format";
    if (restrictions.mime_types) {
      if (!isMimeType(target.mime_type)) return "unknown_resource_facts";
      if (
        !selected(
          restrictions.mime_types,
          (value) => value === target.mime_type,
        )
      )
        return "restricted_format";
    }
  }

  const sharing = restrictions.sharing;
  if (sharing) {
    if (target.sharing !== "private" && target.sharing !== "shared")
      return "unknown_resource_facts";
    if (target.sharing === "shared") {
      const exception = sharing.exceptions?.some(inResource) ?? false;
      if ((sharing.default === "deny") !== exception)
        return "restricted_sharing";
    }
  }
  return undefined;
}
