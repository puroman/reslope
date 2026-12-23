import { useSyncExternalStore, type ReactNode } from "react";
import { Pin, Share2, X } from "lucide-react";
import { useRevalidator } from "react-router";
import { Button, Table, Tooltip } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import ArtifactCard, { kindLabel } from "@reslope/ui/feed/artifact-card";
import { ArtifactStatusChip, artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { gridClass, pinToggle, streamClass } from "@reslope/ui/feed/classes";
import Faces from "@reslope/ui/feed/faces";
import SiteVersionCell from "@reslope/ui/feed/site-version-cell";
import { useAudienceText } from "@reslope/ui/sharing/audience-text";
import { tableAccessLabel } from "@reslope/ui/feed/card-access";
import { TagChips } from "@reslope/ui/feed/tag-rail";
import type { FeedView } from "@reslope/ui/feed/view-switch";
import { relTime } from "@reslope/ui/rel-time";
import { useUi } from "@reslope/ui/runtime";
import { FeedLink, type useFeedItemActions } from "./feed-item-actions";
import type { Presentation } from "./presentation";

type Item = Presentation["items"][number];
const subscribeNever = () => () => {};

/* With a mouse the row's actions show on hover, on keyboard focus, while their menu is open and when marked to stay. */
const rowActions = cn(
  "inline-flex items-center justify-end gap-1 [&>*]:transition-opacity [&>*]:duration-(--duration-instant) [&>*]:ease-linear",
  "[@media(hover:hover)_and_(pointer:fine)]:[&>:not([aria-pressed=true],[data-popup-open],[data-persist])]:opacity-0",
  "group-hover/row:[&>:not([aria-pressed=true],[data-popup-open],[data-persist])]:opacity-100",
  "group-focus-within/row:[&>:not([aria-pressed=true],[data-popup-open],[data-persist])]:opacity-100",
);
/* The upload button for picking an artifact to update takes the corner of the cover, over the live badge. */
const itemClass = cn(
  "lib-item relative min-w-0 data-unavailable:pointer-events-none data-unavailable:opacity-50",
  "[&>.lib-update-pick]:absolute [&>.lib-update-pick]:start-2 [&>.lib-update-pick]:top-2 [&>.lib-update-pick]:z-(--layer-raised) [&:has(>.lib-update-pick)_.ds-card-leading]:hidden",
);

export function FeedResults({ view, items, actions, tagGroups, toggleTag, updatePicking, selected, selectionBox, removeRecent, canPin }: {
  view: FeedView; items: Item[]; actions: ReturnType<typeof useFeedItemActions>; tagGroups: string[];
  toggleTag: (tag: string) => void; updatePicking: boolean; selected: readonly string[];
  canPin: boolean; removeRecent?: (slug: string) => void;
  selectionBox: (item: Item) => ReactNode;
}) {
  const { t, locale, request } = useUi();
  const audienceText = useAudienceText();
  const revalidator = useRevalidator();
  const table = view === "list";
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const rows = items.map(item => {
    const slug = item.id;
    const site = { ...item, slug, updatedAt: item.updatedAt ?? 0 };
    const href = item.history?.href ?? artifactReferenceHref(slug, item.status);
    const preview = item.history?.preview ?? "/api/preview/" + encodeURIComponent(slug) + "?thumb=1";
    const checkbox = selectionBox(item);
    const unavailable = item.history?.unavailable;
    const reason = unavailable && t(unavailable === "taken_down" ? "Taken down" : "No longer available");
    const label = t("Remove from view history");
    const menu = unavailable && removeRecent ? <Tooltip label={label}><Button variant={table ? "ghost" : "glass"} size={table ? "xs" : "sm"} iconOnly compactTouch={!table} data-persist
      aria-label={label} onClick={() => removeRecent(slug)}><X aria-hidden="true" /></Button></Tooltip> : actions.render(item, canPin, table ? "row" : "card");
    const share = !unavailable && item.permissions?.canManageSharing ? (anchor: HTMLElement) => actions.share(item, anchor) : undefined;
    const pin = canPin && !unavailable ? () => void actions.togglePin(item) : undefined;
    const isSelected = selected.includes(slug);
    const blocked = updatePicking && !item.permissions?.canEditContent;
    if (table) return <tr key={slug} className="group/row data-selected:bg-accent data-unavailable:pointer-events-none data-unavailable:opacity-50" data-artifact-id={slug} data-slug={slug} data-selected={isSelected || undefined} data-unavailable={blocked || undefined}>
      <th scope="row"><span className="flex min-w-0 items-center gap-2">
        {checkbox}
        <span className="lib-site-title grid min-w-0 py-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <FeedLink className="truncate font-medium text-foreground no-underline" slug={slug} href={href}>{site.title}</FeedLink>
            <ArtifactStatusChip status={site.status} />
          </span>
          <small className="text-[13px]/[18px] font-normal text-muted-foreground sm:text-xs/4">{reason ?? kindLabel(site.kind, t)}{!reason && site.takenDownAt ? " · " + t("Taken down") : ""}</small>
        </span>
        {site.tags?.length ? <TagChips tags={site.tags} groups={tagGroups} onSelect={toggleTag} limit={3} quiet /> : null}
      </span></th>
      <td><Faces participants={site.participants} max={4} /></td>
      <td>{tableAccessLabel(item, t, audienceText.label)}</td>
      <td><SiteVersionCell key={slug} site={site}
        SiteLink={FeedLink} request={request} canManage={Boolean(share)} onMutated={() => { void revalidator.revalidate(); }} /></td>
      <td><span className="text-muted-foreground" suppressHydrationWarning>{item.updatedAt != null && relTime(item.updatedAt, t, locale)}</span></td>
      <td><span className={rowActions}>{updatePicking && actions.picker(item)}
        {share && <Tooltip label={t("Share")}><Button variant="ghost" size="xs" iconOnly aria-label={t("Share")} onClick={event => share(event.currentTarget)}><Share2 aria-hidden="true" /></Button></Tooltip>}
        {pin && <Tooltip label={t(item.pinned ? "Unpin artifact" : "Pin artifact")}><Button variant="ghost" size="xs" iconOnly className={pinToggle} pressed={Boolean(item.pinned)}
          aria-label={t(item.pinned ? "Unpin artifact" : "Pin artifact")} onClick={pin}><Pin aria-hidden="true" /></Button></Tooltip>}
        {menu}</span></td>
    </tr>;
    return <div key={slug} className={itemClass} data-artifact-id={slug} data-slug={slug} data-unavailable={blocked || undefined}>
      {updatePicking && actions.picker(item)}
      <ArtifactCard site={site} SiteLink={FeedLink} variant={view === "feed" ? "feed" : "grid"} href={href} preview={preview} unavailable={reason} actions={menu}
        pinned={item.pinned} leading={checkbox} selected={isSelected}
        onShare={share && ((_site, anchor) => share(anchor))} onTogglePin={pin} tagGroups={tagGroups} onSelectTag={toggleTag} />
    </div>;
  });
  return <div id="feed-results" className="lib-results" data-ready={ready || undefined}>{table
    ? <Table className="lib-table" aria-label={t("Artifacts")}>
      <thead><tr><th scope="col">{t("Site")}</th><th scope="col">{t("Involved")}</th><th scope="col">{t("Access")}</th>
        <th scope="col">{t("Versions")}</th><th scope="col">{t("Updated")}</th><td aria-hidden="true" /></tr></thead>
      <tbody>{rows}</tbody>
    </Table>
    : <div className={view === "grid" ? gridClass : streamClass}>{rows}</div>}</div>;
}
