import { Folder, Folders, Hash, Inbox, LayoutTemplate } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import { Dot, NavButton, NavGroup, NavItem } from "@reslope/ui/design";
import { ArtifactIcon } from "@reslope/ui/feed/artifact-icon";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { useUi } from "@reslope/ui/runtime";
import { useShell } from "./app-shell";
import type { Presentation } from "./presentation";
import { TEMPLATES_MARK } from "./templates";
import { filterIn, filterName, FILTERS, SCOPES } from "./filters";
import type { PinnedCollections } from "./use-pinned-collections";

export type FilterChange = (patch: Record<string, string | string[] | null>) => void;

/** Every place in the sidebar starts without the filters of the one before. */
const start = Object.fromEntries([...FILTERS, "scope", "folder"].map(key => [key, null]));

export function FeedFilters({ listing, close, change, place, collections, templates, visitor }: {
  /** A place that only the browser knows. */
  place?: "recent" | "collections" | "templates"; close: () => void; change: FilterChange;
  collections: PinnedCollections;
  /** False where the server has no templates for this person. */
  templates: boolean;
  /** Someone without an account, where publishing needs one. */
  visitor: boolean;
  /** Without a query, no place is the current one. */
  listing: Partial<Pick<Presentation, "query" | "folders" | "pinned" | "pinnedTotal">>;
}) {
  const { t } = useUi(), { notifications } = useShell();
  const { pathname, search } = useLocation(), navigate = useNavigate();
  const { query, folders = [], pinned = [], pinnedTotal = 0 } = listing;
  const folder = query && "folder" in query ? query.folder : "all", here = query && filterIn(new URLSearchParams(pathname === "/" ? search : ""));

  function go(place: Record<string, string | string[]>) {
    close();
    change({ ...start, ...place });
  }
  const scope = (wanted: "feed" | "pinned" | "public", current: boolean) => {
    const [, label, Icon] = SCOPES.find(([name]) => name === wanted)!;
    return <NavButton id={"feed-scope-" + wanted} icon={<Icon />} onClick={() => go(wanted === "feed" ? {} : { scope: wanted })} current={current}>{t(label)}</NavButton>;
  };
  const filters = collections.filters.flatMap(address => {
    const params = new URLSearchParams(address), id = params.get("folder"), tag = params.getAll("tag"), name = params.get("scope") ?? "";
    // A collection that is gone takes its filters along.
    if (id && !folders.some(folder => folder.id === id)) return [];
    const label = filterName(address, folders, t), Icon = id ? Folder : name === "collections" ? Folders : SCOPES.find(([scope]) => scope === name)?.[2] ?? Hash;
    return <NavButton key={address} data-filter={address} icon={<Icon />} title={label} current={address === here}
      onClick={() => go({ ...(name && { scope: name }), ...(id && { folder: id }), tag })}>{label}</NavButton>;
  });
  const kept = here !== undefined && collections.filters.includes(here), everyPin = query?.scope === "pinned";
  const inside = folder !== "all" && !collections.has(folder);

  // What narrows the library down is in the menu above the list. Only what somebody pinned is here as well.
  return visitor ? <NavGroup>{scope("public", Boolean(query))}</NavGroup> : <>
    <NavGroup heading={t("Library")}>
      {scope("feed", Boolean(query) && (!place || place === "recent") && !kept && !everyPin && folder === "all")}
      <NavButton id="feed-collections" icon={<Folders />} onClick={() => go({ scope: "collections" })} current={!kept && (place === "collections" || inside)}>{t("Collections")}</NavButton>
      {templates && <NavButton id="feed-templates" icon={<LayoutTemplate />} current={place === "templates"} onClick={() => { close(); void navigate("/" + TEMPLATES_MARK); }}>{t("Templates")}</NavButton>}
      {notifications.signedIn && <NavButton id="feed-inbox" icon={<Inbox />} current={pathname === "/inbox"} onClick={() => { close(); void navigate("/inbox"); }}
        trailing={notifications.waiting ? <span className="min-w-5 text-center text-[13px]/[18px] font-medium text-foreground tabular-nums sm:text-xs" aria-label={t("{count} waiting for you", { count: notifications.waiting })}>{notifications.waiting}</span>
          : notifications.unread && <Dot label={t("Some unread")} />}>{t("Inbox")}</NavButton>}
    </NavGroup>
    {(pinned.length > 0 || collections.pinned.length > 0 || filters.length > 0 || everyPin) && <NavGroup id="feed-pins" heading={t("Pinned")}>
      {pinned.map(({ slug, title, kind, status, iconVersion }) => <NavItem key={slug} data-pinned-artifact={slug} href={artifactReferenceHref(slug, status)}
        state={{ directory: pathname === "/" ? pathname + search : "/" }} onClick={close} icon={<ArtifactIcon slug={slug} title={title} kind={kind} iconVersion={iconVersion} />}>{title}</NavItem>)}
      {(pinnedTotal > pinned.length || everyPin) && scope("pinned", everyPin)}
      {collections.pinned.map(({ id, name }) => <NavButton key={id} data-folder-id={id} icon={<Folder />} title={name} onClick={() => go({ folder: id })}
        current={!kept && folder === id}>{name}</NavButton>)}
      {filters}
    </NavGroup>}
  </>;
}
