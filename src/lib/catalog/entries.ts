import { BadRequestError } from "../errors";
import type { DirectoryEntry, DirectoryQuery } from "../directory-query";

type Boundary = { value: string | number; key: string };

export function afterEntry({ sort, cursor }: DirectoryQuery): Boundary | undefined {
  if (!cursor) return;
  if (cursor.length <= 8192 && /^[\w-]+$/.test(cursor)) {
    try {
      const [order, value, key] = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (order === sort && typeof key === "string" && key && !key.includes("\0") &&
          (sort === "title" ? typeof value === "string" && !value.includes("\0") : Number.isSafeInteger(value))) {
        return { value, key };
      }
    } catch { /* Invalid encoding or JSON. */ }
  }
  throw new BadRequestError("Invalid feed cursor");
}

type Row = Record<string, unknown>;
export type TemplateEntry = Extract<DirectoryEntry, { kind: "template" }>;

/** A page has one row per picture. The cursor always follows the entry, including all its pictures. */
export function entryPage(query: DirectoryQuery & { pageSize: number }, rows: Row[], templates: ReadonlyMap<string, TemplateEntry>) {
  const total = Number(rows[0].entry_total);
  const entries: DirectoryEntry[] = [];
  let last: Row | undefined;
  for (const row of rows) {
    if (!row.entry_key) continue;
    if (row.entry_key !== last?.entry_key) {
      const template = templates.get(String(row.entry_key));
      if (template) entries.push(template);
      else if (row.collection_id == null) entries.push({ kind: "artifact", slug: String(row.slug) });
      else entries.push({
        kind: "collection", id: String(row.collection_id), name: String(row.entry_title),
        updatedAt: Number(row.entry_time), count: Number(row.entry_count), previews: [],
      });
    }
    const entry = entries[entries.length - 1];
    if (entry.kind === "collection" && row.slug) entry.previews.push(String(row.slug));
    last = row;
  }
  const nextCursor = last && Number(last.position) < total
    ? Buffer.from(JSON.stringify([query.sort, query.sort === "title" ? last.sort_title : Number(last.entry_time), last.entry_key])).toString("base64url")
    : null;
  const page = Math.floor((Number(rows[0].position ?? 1) - 1) / query.pageSize);
  return { query: { ...query, page }, total, entries, nextCursor };
}
