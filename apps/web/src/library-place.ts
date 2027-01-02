/** What narrows the library down without naming a part of it. */
const NARROWING = ["q", "folder", "tag", "kind", "sharing", "include_drafts", "include_retired"];
const narrows = (params: URLSearchParams, names = NARROWING) => names.some(name => params.getAll(name).some(value => !["", "all"].includes(value.trim())));

const PLACES = ["owned", "collab", "feed", "pinned", "recent", "public", "collections"];

/** The part of the library behind an address. The bare one opens the person's own artifacts. One that only narrows something down looks through everything, as older links expect. */
export function placeOf(params: URLSearchParams) {
  const named = params.get("scope") ?? params.get("tab") ?? "";
  return PLACES.includes(named) ? named : narrows(params) ? "feed" : "owned";
}

/** The parts that lay collections among the artifacts. */
export const LISTS = ["owned", "collab", "feed"];
/** Whether an address shows the whole of such a part, apart from a search. */
export const isWhole = (params: URLSearchParams) => LISTS.includes(placeOf(params)) && !narrows(params, NARROWING.filter(name => name !== "q"));

/** Changes an address and keeps the part of the library it shows, unless the change names another. An empty value takes a parameter away. */
export function changed(params: URLSearchParams, patch: Record<string, string | string[]>) {
  const next = new URLSearchParams(params);
  next.delete("page");
  next.delete("tab");
  next.set("scope", placeOf(params));
  for (const [name, value] of Object.entries(patch)) {
    next.delete(name);
    for (const entry of [value].flat()) if (entry) next.append(name, entry);
  }
  // The shortest address of the same part.
  const short = new URLSearchParams(next);
  short.delete("scope");
  return placeOf(short) === placeOf(next) ? short : next;
}
