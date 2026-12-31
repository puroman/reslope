import { type ReactNode, type HTMLAttributes, useRef } from "react";
import { Globe, KeyRound, Link2, Lock, LogIn, Users, type LucideIcon } from "lucide-react";
import { cn } from "../cn";
import { Card } from "../design";
import { relTime, shortTime } from "../rel-time";
import { useUi } from "../runtime";
import { artifactReferenceHref, StatusWord } from "./artifact-status";
import { cardAccess, CARD_ACCESS_LABELS, type CardAccess } from "./card-access";
import { whoClass } from "./classes";
import type { FeedView } from "./controls";
import { Caption } from "./feed-list";
import { coverSource } from "./core/links";
import Cover from "./cover";
import type { CardSite, SiteAnchor } from "./model";
import ProgressivePreview from "./progressive-preview";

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

/** The picture of an artifact, on its own card or on a collection's. */
export function ArtifactPicture({ site, reference, href, preview, unavailable }: { site: CardSite; reference: string; href?: string; preview?: string; unavailable?: boolean }) {
  if (unavailable || site.kind === "document") return <Cover site={site} />;
  const source = coverSource(site, reference, href, preview);
  return <ProgressivePreview site={source.site} src={source.src} key={[site.slug, site.updatedAt, source.src].join(":")} />;
}

export default function ArtifactCard<T extends CardSite>({ site, SiteLink, layout, href, preview, unavailable, word, actions }: {
  site: T; SiteLink: SiteAnchor; layout?: FeedView; href?: string; preview?: string; unavailable?: string; actions?: ReactNode;
  /** What the host has to say after the status, such as that changes are not sent. */
  word?: { text: string; loud: boolean };
}) {
  const { t, locale } = useUi();
  const { title, slug, status } = site;
  const reference = artifactReferenceHref(slug, status);
  const author = site.relationship === "owned" ? t("You") : site.authorName;
  return <div className="lib-card min-w-0" {...useCardMenu()}>
    <Card title={title} layout={layout === "table" ? "list" : "grid"} actions={actions}
      cover={<ArtifactPicture site={site} reference={reference} href={href} preview={preview} unavailable={Boolean(unavailable)} />}
      renderLink={link => <SiteLink {...link} href={href ?? reference} slug={slug} aria-label={t("Open {title}", { title })} />}
      meta={<Caption view={layout} icon={<AccessBadge site={site} />} who={author || (unavailable ?? relTime(site.updatedAt, t, locale))}
        when={author && (unavailable ?? relTime(site.updatedAt, t, locale))} short={unavailable ?? shortTime(site.updatedAt, t, locale)}>
        {!unavailable && <StatusWord site={site} />}
        {!unavailable && word && <span className={cn("lib-word max-w-3/4 flex-none truncate font-medium", word.loud ? "text-warning-foreground" : "text-(--color-text-secondary)")}>{word.text}</span>}
      </Caption>} />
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
