import type { pageOfMine } from "../db-sites";
import { encodeListingCursor, leanListingRow, trimToListingBudget } from "../listing-page";
import type { SiteSummary } from "../types";

export async function mine(page: Awaited<ReturnType<typeof pageOfMine>>, decorate: (items: SiteSummary[]) => Promise<SiteSummary[]>) {
  const items = await decorate(page.rows);
  function response(rows: SiteSummary[], hasMore = true) {
    const next = hasMore && rows.length ? encodeListingCursor(rows[rows.length - 1]) : null;
    const group = (owner: boolean) => rows.filter(row => page.owned.has(row.slug) === owner).map(row => leanListingRow({ ...row }));
    return { scope: "mine", owned: group(true), collaborating: group(false), total: page.total, hasMore, nextCursor: next, next };
  }
  const kept = trimToListingBudget(items, response);
  return response(kept, page.hasMore || kept.length < items.length);
}
