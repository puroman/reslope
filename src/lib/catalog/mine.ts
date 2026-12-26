import { encodeListingCursor, leanListingRow, trimToListingBudget, type ListableRow } from "../listing-page";

type Page<T> = { rows: T[]; owned: Set<string>; total: number; hasMore: boolean };
export async function mine<T extends ListableRow>(page: Page<T>, decorate: (items: T[]) => Promise<T[]>) {
  const items = await decorate(page.rows);
  function response(rows: T[], hasMore = true) {
    const next = hasMore && rows.length ? encodeListingCursor(rows[rows.length - 1]) : null;
    const group = (owner: boolean) => rows.filter(row => page.owned.has(row.slug) === owner).map(row => leanListingRow({ ...row } as Record<string, unknown>));
    return { scope: "mine", owned: group(true), collaborating: group(false), total: page.total, hasMore, nextCursor: next, next };
  }
  const kept = trimToListingBudget(items, response);
  return response(kept, page.hasMore || kept.length < items.length);
}
