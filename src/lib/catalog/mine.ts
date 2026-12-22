import { encodeListingCursor, leanListingRow, listingPage, sortNewestFirst, trimToListingBudget, type ListableRow, type ListingPageParams } from "../listing-page";

export async function mine<T extends ListableRow>(owned: T[], shared: T[], params: ListingPageParams, decorate: (items: T[]) => Promise<T[]>) {
  const unique = new Map(shared.concat(owned).map(site => [site.slug, site]));
  const owners = new Set(owned.map(site => site.slug));
  const page = listingPage(sortNewestFirst(Array.from(unique.values())), params);
  const items = await decorate(page.rows);
  function response(rows: T[], hasMore = true) {
    const next = hasMore && rows.length ? encodeListingCursor(rows[rows.length - 1]) : null;
    const group = (owner: boolean) => rows.filter(row => owners.has(row.slug) === owner).map(row => leanListingRow({ ...row } as Record<string, unknown>));
    return { scope: "mine", owned: group(true), collaborating: group(false), total: page.total, hasMore, nextCursor: next, next };
  }
  const kept = trimToListingBudget(items, response);
  return response(kept, page.hasMore || kept.length < items.length);
}
