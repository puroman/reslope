import { type ReactNode, type HTMLAttributes, useRef } from "react";
import { BadgeCheck, Globe, KeyRound, Link2, Lock, LogIn, Pin, Share2, Users, type LucideIcon } from "lucide-react";
import { cn } from "../cn";
import { DataFreshness } from "../data-freshness";
import { Button, Card, Tooltip } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import { artifactReferenceHref, ArtifactStatusChip, officialLinkClass, OfficialMark } from "./artifact-status";
import { cardAccess, CARD_ACCESS_LABELS, type CardAccess } from "./card-access";
import { metaClass, pinToggle, whoClass } from "./classes";
import { coverSource, officialLink } from "./core/links";
import Cover from "./cover";
import Faces from "./faces";
import type { CardSite, SiteAnchor } from "./model";
import ProgressivePreview from "./progressive-preview";
import { TagChips } from "./tag-rail";

const formats = { document: "Document", folder: "Site folder", single: "Web page" };
export const kindLabel = (kind: CardSite["kind"], t: (name: string) => string) => t(formats[kind]);
export const ACCESS_ICONS: Record<CardAccess, LucideIcon> = {
  link: Link2, public: Globe, private: Lock, passcode: KeyRound, team: Users, signed_in: LogIn,
};

export function AccessBadge({ site }: { site: Pick<CardSite, "visibility" | "access"> }) {
  const { t } = useUi();
  const key = cardAccess(site);
  if (!key) return null;
  const Mark = ACCESS_ICONS[key];
  const label = t(CARD_ACCESS_LABELS[key]);
  const title = t("Access: {label}", { label });
  return <span role="img" data-label={label} data-access={key} title={title} aria-label={title} className={`lib-access is-${key.replace("_", "-")} inline-flex flex-none text-muted-foreground [&>svg]:size-3.5`}>
    <Mark aria-hidden="true" />
  </span>;
}

/* Over a cover the pin that is on carries its own tint, so it shows on any artifact. */
const cardPin = cn(pinToggle, "aria-pressed:border-brand/60 aria-pressed:bg-[color-mix(in_oklch,var(--brand)_30%,var(--card))] dark:aria-pressed:bg-[color-mix(in_oklch,var(--brand)_30%,var(--card))]");

export type CardProps<T extends CardSite> = {
  site: T; variant?: "feed" | "grid"; selected?: boolean; pinned?: boolean;
  actions?: ReactNode; leading?: ReactNode; sharingStatus?: ReactNode;
  href?: string; preview?: string; unavailable?: string; note?: string;
  tagGroups?: readonly string[]; onSelectTag?: (value: string) => void;
  onShare?: (item: T, button: HTMLElement) => void; onTogglePin?: (slug: string) => void;
};
type Tile<T extends CardSite> = CardProps<T> & { SiteLink: SiteAnchor };

function Caption<T extends CardSite>({ site, SiteLink, variant, unavailable, note, tagGroups = [], onSelectTag }: Tile<T>) {
  const { t, locale } = useUi();
  const { slug, status, tags = [], officialVersionId, officialVersionNumber, participants } = site;
  const stream = variant === "feed";
  const description = stream && site.description;
  const author = site.relationship === "owned" ? t("You") : site.authorName ?? kindLabel(site.kind, t);
  const date = unavailable ?? note ?? relTime(site.updatedAt, t, locale);
  const n = officialVersionNumber ?? "";
  const title = t("Official v{n}", { n });
  return <>
    <span className={metaClass}>
      <AccessBadge site={site} />
      <span suppressHydrationWarning className={whoClass}>{author} · {date}</span>
      <ArtifactStatusChip status={status} showOfficial={false} /><OfficialMark status={status} />
      {!status && officialVersionId && <SiteLink className={officialLinkClass} slug={slug} href={officialLink(slug, officialVersionId)}
        title={title} aria-label={title}><BadgeCheck aria-hidden="true" />{t("v{n}", { n })}</SiteLink>}
      <Faces participants={participants} max={stream ? 4 : 3} neutral />
    </span>
    {(description || tags.length > 0) && <div className="grid min-w-0 basis-full gap-1.5">
      {description && <p title={description} className="lib-description m-0 truncate text-base/6 text-(--color-text-secondary) sm:text-sm/5">{description}</p>}
      {tags.length > 0 && <TagChips quiet tags={tags} limit={stream ? 6 : 3} groups={tagGroups} onSelect={onSelectTag} />}
    </div>}
  </>;
}

function Tool({ label, pressed, run }: { label: string; pressed?: boolean; run(target: HTMLElement): void }) {
  const Icon = pressed === undefined ? Share2 : Pin;
  return <Tooltip label={label}><Button size="sm" compactTouch iconOnly variant="glass" aria-label={label}
    pressed={pressed} className={pressed === undefined ? undefined : cardPin} data-persist={pressed || undefined}
    onClick={event => { event.preventDefault(); event.stopPropagation(); run(event.currentTarget); }}>
    <Icon aria-hidden="true" />
  </Button></Tooltip>;
}

export default function ArtifactCard<T extends CardSite>(props: Tile<T>) {
  const { t } = useUi();
  const { site, SiteLink, leading, selected, unavailable, pinned = false, actions, onShare, onTogglePin } = props;
  const { title, slug, status, dataUpdatedAt } = site;
  const source = coverSource(site, artifactReferenceHref(slug, status), props.href, props.preview);
  const show = !selected && !leading;
  const tools = show && (actions || onShare || onTogglePin) ? <>
    {onShare && <Tool label={t("Share")} run={button => onShare(site, button)} />}
    {actions}
    {onTogglePin && <Tool pressed={pinned} label={t(pinned ? "Unpin artifact" : "Pin artifact")} run={() => onTogglePin(slug)} />}
  </> : undefined;
  const cover = unavailable || site.kind === "document" ? <Cover site={site} />
    : <ProgressivePreview site={source.site} src={source.src} key={[slug, site.updatedAt, source.src].join(":")} />;
  const badge = show && !unavailable && dataUpdatedAt !== undefined
    ? <>{leading}<DataFreshness className="lib-data-freshness self-center rounded-md border border-border bg-(--glass-strong) px-2 py-0.5 [backdrop-filter:var(--blur)]" updatedAt={dataUpdatedAt} card /></> : leading;
  const gestures = useCardMenu();
  return <div className="lib-card min-w-0" data-pinned={pinned || undefined} data-variant={props.variant ?? "grid"} {...gestures}>
    <Card title={title} selected={selected} actions={tools} leading={badge} cover={cover}
      renderLink={link => <SiteLink {...link} href={source.href} slug={slug} aria-label={t("Open {title}", { title })} />}
      meta={<Caption {...props} />} />
    {props.sharingStatus}
  </div>;
}

function useCardMenu(): HTMLAttributes<HTMLDivElement> {
  const pending = useRef<{ touch: Pick<Touch, "clientX" | "clientY">; timer: ReturnType<typeof setTimeout> } | null>(null);
  const opened = useRef(false);
  function stop() {
    clearTimeout(pending.current?.timer);
    pending.current = null;
  }
  return {
    onTouchEnd: stop, onTouchCancel: stop,
    onTouchStart({ currentTarget, touches }) {
      stop();
      opened.current = false;
      const timer = setTimeout(() => {
        const button = currentTarget.querySelector<HTMLButtonElement>(".ds-card-actions button[aria-haspopup]");
        if (button) { navigator.vibrate?.(10); button.click(); opened.current = true; }
      }, 450);
      pending.current = { timer, touch: touches[0] };
    },
    onTouchMove({ touches }) {
      const start = pending.current?.touch;
      if (start && Math.hypot(start.clientX - touches[0].clientX, start.clientY - touches[0].clientY) > 10) stop();
    },
    onContextMenu(event) { if (opened.current) event.preventDefault(); },
    onClickCapture(event) {
      if (!opened.current) return;
      opened.current = false;
      if (!(event.target as Element).closest("[role=menu]")) { event.stopPropagation(); event.preventDefault(); }
    },
  };
}
