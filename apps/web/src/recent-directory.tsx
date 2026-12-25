import { useEffect } from "react";
import { useLocation } from "react-router";
import { parseDirectoryPageSize } from "@reslope/contracts/directory";
import { forgetRecentEntrance } from "@reslope/ui/feed/recent";
import { updateRecent } from "@reslope/ui/feed/recent-store";
import type { RecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import type { Presentation } from "./presentation";

export function ForgetUnavailableVisit() {
  const { pathname, search } = useLocation();
  useEffect(() => { void updateRecent(entries => forgetRecentEntrance(entries, pathname, search)); }, [pathname, search]);
  return null;
}

export function recentListing(shelf: RecentShelf, params: URLSearchParams, locale: string, listing?: Presentation): Presentation {
  const q = params.get("q")?.trim() ?? "";
  const requested = params.get("kind");
  const kind = requested === "folder" || requested === "single" || requested === "document" ? requested : "all";
  const sort = params.get("sort") === "title" ? "title" : "updated";
  const live = new Map(listing?.items.map(item => [item.id, item]));
  const kindCounts = { single: 0, folder: 0, document: 0 };
  const matching = shelf.items.filter(({ summary }) => {
    if (!summary.title.toLocaleLowerCase(locale).includes(q.toLocaleLowerCase(locale))) return false;
    kindCounts[summary.kind]++;
    return kind === "all" || summary.kind === kind;
  });
  if (sort === "title") matching.sort((a, b) => a.summary.title.localeCompare(b.summary.title, locale));
  const total = matching.length;
  const pageSize = parseDirectoryPageSize(params.get("pageSize"));
  const page = Math.min(Math.max(0, Math.ceil(total / pageSize) - 1), Math.max(0, Number.parseInt(params.get("page") ?? "0", 10) || 0));
  return { viewer: listing?.viewer, publicCount: listing?.publicCount, scopeCounts: listing?.scopeCounts, folders: listing?.folders, kindCounts,
    query: { scope: "feed", folder: "all", sharing: "all", kind, sort, page, pageSize, q, tags: [] }, total,
    items: matching.slice(page * pageSize, (page + 1) * pageSize).map(({summary, href, preview, unavailable}) => {
      const current = live.get(summary.slug);
      const pinned = href !== "/s/" + encodeURIComponent(summary.slug);
      return { ...(pinned ? {} : current), id: summary.slug, title: summary.title, kind: summary.kind, updatedAt: summary.updatedAt,
        authorName: summary.authorName, versionCount: summary.versionCount, takenDownAt: summary.takenDownAt,
        status: summary.status,
        permissions: current?.permissions, pinned: current?.pinned, folderId: current?.folderId,
        history: { href, preview, canCopy: Boolean(listing?.viewer || listing?.anonymous), unavailable } };
    }),
  };
}
