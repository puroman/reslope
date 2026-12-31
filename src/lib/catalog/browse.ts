import { BadRequestError } from "../errors";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { splitTag } from "@reslope/contracts/tag-format";
import type { DirectoryQuery } from "../directory-query";

export function browse(input: DirectoryQuery, folders: { id: string; tags: string[] }[], groups: string[]) {
  const { scope, q, tags = [], folder, pageSize = DIRECTORY_PAGE_SIZE } = input;
  const known = folder === "unfiled" || folders.some(item => item.id === folder);
  const query = { ...input, pageSize, folder: known ? folder : "all" };
  if (input.entries === "search" && !q) throw new BadRequestError("Library search requires q");
  const searching = !!(q || tags.length);
  const feed = scope === "feed" && !searching;
  const details = scope === "owned" || scope === "feed";
  const sharing = details ? input.sharing ?? "all" : "all";
  const inventory = scope === "owned" || scope === "pinned";
  const history = { includeDrafts: input.includeDrafts, activeOnly: !input.includeRetired, keepOwnedHistory: true };
  const status = { ...history, includeDrafts: inventory || history.includeDrafts, activeOnly: history.activeOnly && !searching && !inventory };
  const destination = scope === "public" ? "all" : query.folder;
  const wholeLibrary = scope === "feed" && destination === "all" && (!query.kind || query.kind === "all") && sharing === "all";
  const librarySearch = input.entries === "search" && wholeLibrary && !tags.length;
  const group = scope !== "public" && (input.entries === "collections" || (input.entries === "mixed" && destination === "all"));
  const choices = tagChoices(tags, groups);
  // Only the viewer's own folders are loaded. Each folder must satisfy the entire filter on its own.
  const term = q.toLowerCase();
  const tagged = folders.filter(folder => librarySearch
    ? folder.tags.some(tag => tag.includes(term))
    : group && tags.length > 0 && choices.filters.every(set => set.some(tag => folder.tags.includes(tag))));
  const includeEmpty = wholeLibrary && !q && (tagged.length > 0 || (input.entries === "collections" && !tags.length));
  return { query, status, history, searching, feed, details, sharing, destination, librarySearch, includeEmpty, group, choices, tagged,
    combined: !input.entries && feed && sharing === "all" } as const;
}

export type Plan = ReturnType<typeof browse>;
type Quantity = { tag: string; count: number };

// Tags in the same group are alternatives. Count each group's choices with that group cleared.
export function tagChoices(tags: string[], names: string[]) {
  const group = (tag: string) => splitTag(tag, names).group;
  const choices = new Map<string, string[]>();
  for (const tag of tags) {
    const key = group(tag) ?? ":" + tag;
    choices.set(key, [...choices.get(key) ?? [], tag]);
  }
  const selected = new Set(tags.map(group).filter(Boolean));
  const clauses = (omit: string | null) => [...choices].filter(([key]) => key !== omit).map(([, values]) => values);
  return {
    filters: clauses(null),
    async counts(load: (filters: string[][]) => Promise<Quantity[]>) {
      const result: Quantity[] = [];
      for (const omit of [null, ...selected]) {
        for (const item of await load(clauses(omit))) {
          const key = group(item.tag);
          if ((selected.has(key) ? key : null) === omit) result.push(item);
        }
      }
      return result;
    },
  };
}

export function totals({ query, destination, sharing, details }: Plan, buckets: Record<string, unknown>[]) {
  const counts = { all: 0, unfiled: 0, byId: {} as Record<string, number> };
  const kindCounts = { document: 0, single: 0, folder: 0 };
  const sizes = { all: 0, shared: 0, private: 0 };
  let matched = 0, owned = 0, total = 0;
  for (const bucket of buckets) {
    const { kind, folder_id } = bucket;
    const all = Number(bucket.n), shared = Number(bucket.shared ?? 0);
    matched += all;
    owned += Number(bucket.owned ?? 0);
    const n = { all, shared, private: all - shared }[sharing];
    if (kind === "document" || kind === "folder" || kind === "single") kindCounts[kind] += n;
    if (query.kind && query.kind !== "all" && kind !== query.kind) continue;
    counts.all += n;
    const id = folder_id == null ? null : String(folder_id);
    if (id === null) counts.unfiled += n;
    else if (n) counts.byId[id] = n + (counts.byId[id] ?? 0);
    if (destination !== "all" && (destination === "unfiled" ? id !== null : destination !== id)) continue;
    sizes.all += all;
    sizes.shared += shared;
    sizes.private += all - shared;
    total += n;
  }
  const last = Math.floor(Math.max(0, total - 1) / query.pageSize);
  return { matched, owned, total, counts, kindCounts, sharingCounts: details ? sizes : undefined,
    query: { ...query, page: Math.min(last, query.page) } };
}
