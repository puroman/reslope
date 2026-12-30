import { useEffect } from "react";
import { useLocation } from "react-router";
import { parseDirectoryPageSize } from "@reslope/contracts/directory";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { forgetRecentEntrance } from "@reslope/ui/feed/recent";
import { updateRecent } from "@reslope/ui/feed/recent-store";
import type { RecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import type { Presentation } from "./presentation";

export function ForgetUnavailableVisit() {
  const { pathname, search } = useLocation();
  useEffect(() => { void updateRecent(entries => forgetRecentEntrance(entries, pathname, search)); }, [pathname, search]);
  return null;
}

export function recentListing(shelf: RecentShelf, params: URLSearchParams, locale: string, listing?: Presentation, pins?: ReadonlySet<string>): Presentation {
  const q = params.get("q")?.trim() ?? "";
  const requested = params.get("kind");
  const kind = requested === "folder" || requested === "single" || requested === "document" ? requested : "all";
  const sort = params.get("sort") === "title" ? "title" : "updated";
  const live = new Map(listing?.items.map(item => [item.id, item]));
  const matching = shelf.items.filter(({ summary }) => {
    return summary.title.toLocaleLowerCase(locale).includes(q.toLocaleLowerCase(locale)) && (kind === "all" || summary.kind === kind);
  });
  if (sort === "title") matching.sort((a, b) => a.summary.title.localeCompare(b.summary.title, locale));
  const total = matching.length;
  const pageSize = parseDirectoryPageSize(params.get("pageSize"));
  const page = Math.min(Math.max(0, Math.ceil(total / pageSize) - 1), Math.max(0, Number.parseInt(params.get("page") ?? "0", 10) || 0));
  return { viewer: listing?.viewer, anonymous: listing?.anonymous, folders: listing?.folders, tagCounts: listing?.tagCounts,
    query: { scope: "feed", folder: "all", sharing: "all", kind, sort, page, pageSize, q, tags: [] }, total,
    items: matching.slice(page * pageSize, (page + 1) * pageSize).map(({summary, href, preview, unavailable}) => {
      const current = live.get(summary.slug);
      // A plain recent link opens the latest version, even when the feed recommends an older official one.
      const sameDestination = href === "/s/" + encodeURIComponent(summary.slug)
        && href === artifactReferenceHref(summary.slug, current?.status);
      return { ...(sameDestination ? current : {}), id: summary.slug, title: summary.title, kind: summary.kind, updatedAt: summary.updatedAt,
        authorName: summary.authorName, versionCount: summary.versionCount, takenDownAt: summary.takenDownAt,
        status: summary.status,
        // Undefined where nobody knows: then the menu offers neither Pin nor Unpin.
        permissions: current?.permissions, pinned: pins ? pins.has(summary.slug) : current?.pinned, folderId: current?.folderId,
        history: { href, preview, unavailable } };
    }),
  };
}
