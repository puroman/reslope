import { KEPT, NEW_NAMES } from "@reslope/contracts/api-names";

/** An answer with "artifact" and "workspace" in place of the old names, which HTTP answers keep beside them. */
export function newNames<T>(value: T): T {
  if (Array.isArray(value)) return value.map(newNames) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, content]) =>
    [Object.hasOwn(NEW_NAMES, name) ? NEW_NAMES[name] : name, KEPT.includes(name) ? content : newNames(content)])) as T;
}
