import { useRef } from "react";
import { ArrowUp, Check, Clock, Undo2 } from "lucide-react";
import { wantsAnswer, type AskOption, type ReadableNotification } from "@reslope/contracts/notifications";
import { cn } from "../cn";
import { Avatar, Banner, Button, Chip, Dot, Kbd, Pressable, Textarea } from "../design";
import { focusRing } from "../design/control-classes";
import { smallText } from "../design/overlay";
import { relTime, shortTime } from "../rel-time";
import { useUi, type UiLink } from "../runtime";
import type { Move } from "./use-inbox";

const quiet = cn("text-muted-foreground", smallText);
/** The number that picks it, where there is a keyboard. */
const Key = ({ n }: { n: number }) => <Kbd aria-hidden="true" className="hidden flex-none [@media(hover:hover)_and_(pointer:fine)]:inline-grid">{n}</Kbd>;

/** What it is about, in one line. The name of whoever reads it says nothing at the start of a mention. */
export const subjectOf = ({ ask, excerpt }: ReadableNotification, me?: string) => ask?.question ?? (me && excerpt.startsWith(`@${me} `) ? excerpt.slice(me.length + 2) : excerpt);

/** What was done with it, as the list and the message say it. */
export function useOutcome() {
  const { t } = useUi();
  return (item: ReadableNotification, move: Move) => move === "later" ? t("Back tomorrow") : move === "done" ? t("Closed")
    : "text" in move ? move.text : item.ask?.options.find(({ id }) => id === move.option)?.label ?? t("Answered");
}

/** One line of the inbox: who, what and when. Once it is settled it stays in its place and says what was decided. */
export function InboxRow({ item, me, current, move, problem, open, back }: { item: ReadableNotification; me?: string; current: boolean; move?: Move; problem: boolean; open: () => void; back?: () => void }) {
  const { t, locale } = useUi(), outcome = useOutcome(), { ask, agent, readAt, createdAt, siteTitle, excerpt } = item;
  const author = item.author || t("Participant"), fresh = !move && !readAt, strong = fresh || !move && wantsAnswer(item), Icon = move === "later" ? Clock : Check;
  return <li className="relative">
    <Pressable data-message={item.id} aria-current={current ? "true" : undefined} onClick={open}
      className={cn("flex w-full min-w-0 cursor-pointer appearance-none gap-3 rounded-xl border-0 bg-transparent px-3 py-2.5 text-start font-sans text-foreground hover:bg-foreground/4 aria-[current=true]:bg-foreground/7", focusRing, "focus-visible:-outline-offset-2")}>
      <Avatar name={author} size="lg" decorative className={cn(move && "opacity-50")} />
      <span className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <bdi className={cn("min-w-0 truncate text-base/6 sm:text-sm/5", strong ? "font-semibold" : "text-(--color-text-secondary)")}>{author}</bdi>
          {agent && <span className={cn(quiet, "flex-none")}>{t("Agent")}</span>}
          <span className="ms-auto flex flex-none items-center gap-1.5">{problem ? <Chip tone="danger">{t("Not sent")}</Chip> : !move && ask?.blocking && <Chip tone="warning">{t("Waiting")}</Chip>}<time className={quiet} dateTime={new Date(createdAt).toISOString()}>{shortTime(createdAt, t, locale)}</time>{fresh && <Dot label={t("Unread")} />}</span>
        </span>
        <span className={cn("truncate text-base/6 sm:text-sm/5", strong ? "font-medium" : "text-(--color-text-secondary)")}>{subjectOf(item, me) || t("Image attachment")}</span>
        {move ? <span className={cn("flex min-w-0 items-center gap-1.5 text-(--color-text-secondary)", smallText, back && "pe-14")}><Icon size={14} aria-hidden="true" className="flex-none" /><span className="truncate">{outcome(item, move)}</span></span>
          : <span className={cn(quiet, "truncate")}>{ask && excerpt ? excerpt : siteTitle}</span>}
      </span>
    </Pressable>
    {back && <Button variant="ghost" size="xs" className="absolute end-2 bottom-1.5" onClick={back}>{t("Undo")}</Button>}
  </li>;
}

/** Pictures lie side by side, and everything else one below the other. A press is the answer.
    The next question comes to the same place, and the second press of a double click is not its answer. */
function Options({ options, choose }: { options: AskOption[]; choose: (id: string) => void }) {
  const { t, path } = useUi(), pictures = options.every(({ picture }) => picture);
  const words = (option: AskOption, n: number) => <>
    <span className="grid min-w-0 flex-1"><span className="text-base/6 font-medium sm:text-sm/5">{option.label}</span>{option.detail && <span className={quiet}>{option.detail}</span>}</span>
    {option.suggested && <Chip className="flex-none">{t("Suggested")}</Chip>}<Key n={n} />
  </>;
  const reset = cn("cursor-pointer appearance-none border-0 p-0 text-start font-sans text-foreground", focusRing);
  if (pictures) return <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
    {options.map((option, index) => <Pressable key={option.id} data-option={option.id} className={cn(reset, "group/option grid content-start gap-2.5 rounded-xl bg-transparent")} onClick={({ detail }) => { if (detail < 2) choose(option.id); }}>
      <span className="block aspect-[16/10] overflow-hidden rounded-xl bg-card shadow-(--shadow-md) transition-[scale,box-shadow] duration-(--duration-base) ease-out group-hover/option:shadow-(--shadow-lg) motion-safe:group-hover/option:scale-103 motion-safe:group-active/option:scale-100">
        <img src={/^(?:data|blob):/.test(option.picture!) ? option.picture : path(option.picture!)} alt="" className="size-full object-cover" />
      </span>
      <span className="flex min-h-5 items-center gap-2">{words(option, index + 1)}</span>
    </Pressable>)}
  </div>;
  return <div className="grid gap-2">
    {options.map((option, index) => <Pressable key={option.id} data-option={option.id} onClick={({ detail }) => { if (detail < 2) choose(option.id); }}
      className={cn(reset, "flex min-h-12 items-center gap-3 rounded-xl bg-foreground/4 px-4 py-2.5 transition-[background-color] duration-(--duration-instant) hover:bg-foreground/8 dark:bg-foreground/8 dark:hover:bg-foreground/14")}>{words(option, index + 1)}</Pressable>)}
  </div>;
}

/** The person's own words. Always there, because no list of answers is ever complete. */
function Reply({ label, draft, setDraft, send }: { label: string; draft: string; setDraft: (text: string) => void; send: (text: string) => void }) {
  const { t } = useUi(), text = draft.trim(), form = useRef<HTMLFormElement>(null);
  return <form ref={form} className="relative" onSubmit={event => { event.preventDefault(); if (text) send(text); }}>
    <Textarea rows={1} aria-label={label} placeholder={label} value={draft} maxLength={4000} onChange={event => setDraft(event.target.value)}
      className="field-sizing-content max-h-60 min-h-12 resize-none rounded-xl border-transparent bg-foreground/4 px-4 py-3 pe-12 inset-shadow-none hover:border-transparent focus:border-transparent sm:min-h-11 dark:bg-foreground/8 dark:inset-shadow-none"
      onKeyDown={event => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (text) send(text); }
        if (event.key === "Escape") { event.preventDefault(); event.currentTarget.closest<HTMLElement>("article")?.focus(); }
      }} />
    {text && <Button type="submit" variant="primary" size="sm" iconOnly className="absolute end-2 bottom-2 rounded-full" aria-label={t("Send")}><ArrowUp aria-hidden="true" /></Button>}
  </form>;
}

/** One message with everything it takes to answer it. Its artifact lies at the end like an attachment, for the few that need it. */
export function InboxMessage({ item, me, href, Link, beside, move, draft, setDraft, problem, settle, back }: {
  item: ReadableNotification;
  me?: string;
  href: string;
  Link: UiLink;
  /** Where there is room, the artifact opens beside the message. */
  beside?: { shown: boolean; toggle: () => void };
  /** How it was settled. */
  move?: Move;
  draft: string;
  setDraft: (text: string) => void;
  problem: boolean;
  settle: (move: Move) => void;
  back?: () => void;
}) {
  const { t, locale, path } = useUi(), outcome = useOutcome();
  const { ask, agent, siteTitle, versionNumber, excerpt, createdAt, artifact } = item, author = item.author || t("Participant"), age = relTime(createdAt, t, locale), title = `message-${item.id}`;
  const options = ask?.options ?? [], subject = subjectOf(item, me) || t("Image attachment"), Icon = move === "later" ? Clock : Check;
  return <article tabIndex={-1} aria-labelledby={title} data-open={item.id} className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-6 px-8 pt-8 pb-12 outline-none motion-safe:animate-fade-in max-sm:gap-5 max-sm:px-4 max-sm:pt-5">
    <header className="flex min-w-0 items-center gap-3">
      <Avatar name={author} size="xl" decorative />
      <div className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2 text-base/6 font-medium sm:text-sm/5"><bdi className="truncate">{author}</bdi>{agent && <Chip className="flex-none">{t("Agent")}</Chip>}</span>
        <span className={quiet}>{ask?.blocking && !move ? t("Has stopped until you answer") : ask ? t("Asks you to decide") : item.mentioned ? t("Mentioned you") : t("Replied in a discussion you follow")}</span>
      </div>
      <time className={cn(quiet, "flex-none self-start pt-0.5")} dateTime={new Date(createdAt).toISOString()}>{age}</time>
    </header>
    <div className="grid gap-2 wrap-anywhere">
      <h2 id={title} className={cn("m-0", ask ? "text-xl/7 font-semibold text-balance" : "text-[17px]/6.5 font-normal sm:text-base/6")}>{subject}</h2>
      {ask && excerpt && <p className="m-0 whitespace-pre-line text-(--color-text-secondary)">{excerpt}</p>}
    </div>
    {move ? <div className="flex min-h-12 items-center gap-3 rounded-xl bg-foreground/4 py-2 ps-4 pe-2 dark:bg-foreground/8">
      <Icon size={16} aria-hidden="true" className="flex-none text-(--color-text-secondary)" />
      <span className="min-w-0 flex-1 text-base/6 font-medium wrap-anywhere sm:text-sm/5">{outcome(item, move)}</span>
      {back && <Button variant="ghost" size="sm" onClick={back}><Undo2 aria-hidden="true" />{t("Undo")}</Button>}
    </div> : <div className="grid gap-3">
      {options.length > 0 && <Options options={options} choose={option => settle({ option })} />}
      <Reply label={options.length ? t("Or say it in your own words") : t("Reply to {name}", { name: author })} draft={draft} setDraft={setDraft} send={text => settle({ text })} />
    </div>}
    {problem && <Banner tone="danger" announce="assertive">{t("This did not reach the server. Try again.")}</Banner>}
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
