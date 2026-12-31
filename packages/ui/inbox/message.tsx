import type { ReadableNotification } from "@reslope/contracts/notifications";
import { cn } from "../cn";
import { Avatar, Chip, Dot, Pressable } from "../design";
import { focusRing } from "../design/control-classes";
import { smallText } from "../design/overlay";
import { relTime, shortTime } from "../rel-time";
import { useUi, type UiLink } from "../runtime";

const quiet = cn("text-muted-foreground", smallText);

/** What it says. The name of whoever reads it says nothing at the start of a mention. */
const wordsOf = ({ excerpt }: ReadableNotification, me?: string) => me && excerpt.startsWith(`@${me} `) ? excerpt.slice(me.length + 2) : excerpt;

/** One line of the inbox: who, what and when. */
export function InboxRow({ item, me, current, open }: { item: ReadableNotification; me?: string; current: boolean; open: () => void }) {
  const { t, locale } = useUi(), { agent, readAt, createdAt, siteTitle } = item;
  const author = item.author || t("Participant"), fresh = !readAt;
  return <li>
    <Pressable data-message={item.id} aria-current={current ? "true" : undefined} onClick={open}
      className={cn("flex w-full min-w-0 cursor-pointer appearance-none gap-3 rounded-xl border-0 bg-transparent px-3 py-2.5 text-start font-sans text-foreground hover:bg-foreground/4 aria-[current=true]:bg-foreground/7", focusRing, "focus-visible:-outline-offset-2")}>
      <Avatar name={author} size="lg" decorative />
      <span className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <bdi className={cn("min-w-0 truncate text-base/6 sm:text-sm/5", fresh ? "font-semibold" : "text-(--color-text-secondary)")}>{author}</bdi>
          {agent && <span className={cn(quiet, "flex-none")}>{t("Agent")}</span>}
          <span className="ms-auto flex flex-none items-center gap-1.5"><time className={quiet} dateTime={new Date(createdAt).toISOString()}>{shortTime(createdAt, t, locale)}</time>{fresh && <Dot label={t("Unread")} />}</span>
        </span>
        <span className={cn("truncate text-base/6 sm:text-sm/5", fresh ? "font-medium" : "text-(--color-text-secondary)")}>{wordsOf(item, me) || t("Image attachment")}</span>
        <span className={cn(quiet, "truncate")}>{siteTitle}</span>
      </span>
    </Pressable>
  </li>;
}

/** One message. Its artifact lies at the end like an attachment. */
export function InboxMessage({ item, me, href, Link, beside }: {
  item: ReadableNotification;
  me?: string;
  href: string;
  Link: UiLink;
  /** Where there is room, the artifact opens beside the message. */
  beside?: { shown: boolean; toggle: () => void };
}) {
  const { t, locale, path } = useUi();
  const { agent, siteTitle, versionNumber, createdAt, artifact } = item, author = item.author || t("Participant"), title = `message-${item.id}`;
  return <article tabIndex={-1} aria-labelledby={title} data-open={item.id} className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-6 px-8 pt-8 pb-12 outline-none motion-safe:animate-fade-in max-sm:gap-5 max-sm:px-4 max-sm:pt-5">
    <header className="flex min-w-0 items-center gap-3">
      <Avatar name={author} size="xl" decorative />
      <div className="grid min-w-0 flex-1">
        <h2 id={title} className="m-0 flex min-w-0 items-center gap-2 text-base/6 font-medium sm:text-sm/5"><bdi className="truncate">{author}</bdi>{agent && <Chip className="flex-none">{t("Agent")}</Chip>}</h2>
        <span className={quiet}>{t(item.mentioned ? "Mentioned you" : "Replied in a discussion you follow")}</span>
      </div>
      <time className={cn(quiet, "flex-none self-start pt-0.5")} dateTime={new Date(createdAt).toISOString()}>{relTime(createdAt, t, locale)}</time>
    </header>
    <p className="m-0 text-[17px]/6.5 whitespace-pre-line wrap-anywhere sm:text-base/6">{wordsOf(item, me) || t("Image attachment")}</p>
    <Link href={href} data-artifact-link aria-expanded={beside?.shown} onClick={event => {
      if (!beside || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      beside.toggle();
    }} className={cn("-mx-2 flex min-w-0 items-center gap-3 rounded-xl p-2 text-foreground no-underline hover:bg-foreground/4", focusRing)}>
      {artifact?.thumbnailVersion && <img src={path(`/api/thumbnails/${encodeURIComponent(artifact.slug)}?v=${encodeURIComponent(artifact.thumbnailVersion)}`)} alt="" className="aspect-[16/10] w-20 flex-none rounded-lg bg-card object-cover shadow-(--shadow-sm)" />}
      <span className="grid min-w-0 flex-1"><span className="truncate text-base/6 font-medium sm:text-sm/5">{siteTitle}</span><span className={quiet}>{t("Version {n}", { n: versionNumber })} · {t(!beside ? "Open the discussion" : beside.shown ? "Hide artifact" : "Show artifact")}</span></span>
    </Link>
  </article>;
}
