import { Bell, Clock3, Folder, Folders, Globe, Hash, House, LayoutTemplate, Pin, User2, Users } from "lucide-react";
import { useState } from "react";
import { useLocation } from "react-router";
import { Count, Dot, NavButton, NavGroup, NavItem } from "@reslope/ui/design";
import { ArtifactIcon } from "@reslope/ui/feed/artifact-icon";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { useUi } from "@reslope/ui/runtime";
import { onlyHere } from "@reslope/ui/sharing/only-here";
import { useShell } from "./app-shell";
import type { Presentation } from "./presentation";
import type { PinnedCollections } from "./use-pinned-collections";

export type FilterChange = (patch: Record<string, string | string[] | null>) => void;

export const SCOPES = [
  ["feed", "All artifacts", House],
  ["owned", "Yours", User2],
  ["collab", "Shared with you", Users],
  ["pinned", "Pinned", Pin],
  ["recent", "Recent", Clock3],
  ["public", "Public", Globe],
] as const;

/** What narrows a place down. Old addresses still carry filters that have no control any more. */
export const FILTERS = ["q", "kind", "tag", "sharing", "include_drafts", "include_retired"];
/** Every place in the sidebar starts without the filters of the one before. */
const start = Object.fromEntries([...FILTERS, "scope", "folder"].map(key => [key, null]));

export function FeedFilters({ listing, close, change, place, collections, openTemplates, visitor }: {
  /** A place that only the browser knows. */
  place?: "recent" | "collections"; close: () => void; change: FilterChange;
  collections: PinnedCollections;
  /** Missing where the server has no templates for this person. */
  openTemplates?: () => void;
  /** Someone without an account, where publishing needs one. */
  visitor: boolean;
  /** Without a query, no place is the current one. */
  listing: Partial<Pick<Presentation, "query" | "total" | "folders" | "pinned" | "pinnedTotal" | "tagCounts">>;
}) {
  const { t } = useUi(), { notifications } = useShell();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false), [more, setMore] = useState(false);
  const { query, total = 0, folders = [], pinned = [], pinnedTotal = 0, tagCounts = [] } = listing;
  const folder = query && "folder" in query ? query.folder : "all", picked = query?.tags ?? [];
  const tags = [...new Set([...tagCounts.map(({ tag }) => tag), ...picked])].sort((a, b) => a.localeCompare(b));

  function go(place: Record<string, string>) {
    close();
    change({ ...start, ...place });
  }
  const entry = (current: boolean, count = total) => ({ current, trailing: current && count > 0 && <Count>{count}</Count> });
  const scope = (wanted: typeof SCOPES[number][0]) => {
    const [, label, Icon] = SCOPES.find(([name]) => name === wanted)!;
    const current = wanted === (place ?? query?.scope) && folder === "all" && !picked.length;
    return { current, row: <NavButton key={wanted} id={"feed-scope-" + wanted} icon={<Icon />} onClick={() => go(wanted === "feed" ? {} : { scope: wanted })} {...entry(current)}>{t(label)}</NavButton> };
  };
  const everyPin = scope("pinned");
  const places = (["owned", "collab", "recent", "public"] as const).filter(name => !onlyHere() || name === "owned" || name === "recent").map(scope);
  const inside = folder !== "all" && !collections.has(folder);

  return <>
    {visitor ? <NavGroup>{scope("public").row}</NavGroup> : <>{(pinned.length > 0 || collections.pinned.length > 0 || everyPin.current) && <NavGroup id="feed-pins" heading={t("Pinned")}>
      {pinned.map(({ slug, title, kind, status, iconVersion }) => <NavItem key={slug} data-pinned-artifact={slug} href={artifactReferenceHref(slug, status)}
        state={{ directory: pathname === "/" ? pathname + search : "/" }} onClick={close} icon={<ArtifactIcon slug={slug} title={title} kind={kind} iconVersion={iconVersion} />}>{title}</NavItem>)}
      {(pinnedTotal > pinned.length || everyPin.current) && everyPin.row}
      {collections.pinned.map(({ id, name }) => <NavButton key={id} data-folder-id={id} icon={<Folder className="mx-0.5" />} title={name} onClick={() => go({ folder: id })}
        {...entry(folder === id)}>{name}</NavButton>)}
    </NavGroup>}
    <NavGroup heading={t("Library")}>
      {scope("feed").row}
      <NavButton id="feed-collections" icon={<Folders />} onClick={() => go({ scope: "collections" })} {...entry(place === "collections" || inside, inside ? total : folders.length)}>{t("Collections")}</NavButton>
      {openTemplates && <NavButton id="feed-templates" icon={<LayoutTemplate />} aria-haspopup="dialog" onClick={() => { close(); openTemplates(); }}>{t("Templates")}</NavButton>}
      {notifications.signedIn && <NavButton id="feed-notifications" icon={<Bell />} aria-haspopup="dialog" trailing={notifications.unread && <Dot label={t("Some unread")} />}
        onClick={() => { notifications.show(); close(); }}>{t("Notifications")}</NavButton>}
    </NavGroup>
    <NavGroup id="feed-places" heading={t("More")} folded={!more} onToggleFold={() => setMore(!more)}>
      {places.filter(({ current }) => more || current).map(({ row }) => row)}
    </NavGroup></>}
    {tags.length > 0 && <NavGroup id="feed-tags" heading={t("Tags")} folded={!open} onToggleFold={() => setOpen(!open)}>
      {tags.filter(tag => open || picked.includes(tag)).map(tag => <NavButton key={tag} icon={<Hash />} onClick={() => go({ tag, ...(query?.scope === "public" && { scope: "public" }) })}
        {...entry(picked.includes(tag))} title={tag}>{tag}</NavButton>)}
    </NavGroup>}
  </>;
}
