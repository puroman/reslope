import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ArrowLeft, Check, Clock, ExternalLink, Inbox, PanelRight } from "lucide-react";
import { wantsAnswer, type ReadableNotification } from "@reslope/contracts/notifications";
import { cn } from "@reslope/ui/cn";
import { Banner, Button, ButtonLink, EmptyState, Segmented, Tooltip, Waiting } from "@reslope/ui/design";
import { InboxMessage, InboxRow } from "@reslope/ui/inbox/message";
import { useInbox, type Move, type Show } from "@reslope/ui/inbox/use-inbox";
import { useUi, type UiLink } from "@reslope/ui/runtime";
import { usePhone } from "@reslope/ui/use-phone";
import { AccountLanding } from "./account-page";
import { AppHead, ResultCount, useShell } from "./app-shell";
import { InboxArtifact } from "./inbox-artifact";
import { PageWorkspace } from "./page-workspace";
import type { ShellPage } from "./presentation";
import { RouterLink } from "./router-link";

export function InboxPage({ data: { account, instance } }: { data: Extract<ShellPage, { page: "inbox" }> }) {
  const [show, setShow] = useState<Show>("now");
  if (!account.user && account.oidcEnabled) return <AccountLanding instance={instance} />;
  return <PageWorkspace account={account} instance={instance}><Mail key={show} show={show} setShow={setShow} /></PageWorkspace>;
}

const Link = RouterLink as UiLink;
/** The discussion that it is about, in its artifact. */
const target = ({ id, messageId }: ReadableNotification) => `/notifications/${encodeURIComponent(id)}?${new URLSearchParams({ message: messageId, notification: id })}`;
const nothing = { now: "Nothing waits for you", later: "Nothing put off", done: "Nothing answered yet" } as const;

/** A list of messages, and the open one beside it. On a phone the open one takes the place of the list, and Back returns to it. */
function Mail({ show, setShow }: { show: Show; setShow: (show: Show) => void }) {
  const { t } = useUi(), { notifications, account: { user } } = useShell(), me = user?.displayName ?? undefined, phone = usePhone();
  const { groups, busy, failed, loaded, moves, problems, change, markRead, more } = useInbox(show, notifications.waiting);
  const { hash } = useLocation(), navigate = useNavigate(), [drafts, setDrafts] = useState<Record<string, string>>({});
  const list = useRef<HTMLDivElement>(null), pane = useRef<HTMLDivElement>(null), order = useRef<string[]>([]);
  const all = groups.flat(), moveOf = (item: ReadableNotification): Move | undefined => moves[item.id] ?? (show === "done" ? item.answer ?? "done" : undefined);
  const open = all.filter(item => !moveOf(item)), chosen = all.find(({ id }) => id === decodeURIComponent(hash.slice(1)));
  const current = chosen ?? (phone ? undefined : open[0] ?? all[0]), move = current && moveOf(current);
  /** Once the artifact is shown, the next question comes with its own. */
  const [looking, setLooking] = useState(false), artifact = phone ? undefined : current?.artifact, shown = looking ? artifact : undefined;
  const beside = artifact && { shown: looking, toggle: () => setLooking(!looking) };

  /** The address knows which one is open, so that Back from its artifact returns to it. */
  function go(id?: string, focus = false) {
    void navigate(id ? { hash: encodeURIComponent(id) } : { hash: "" }, { replace: !phone || Boolean(chosen), preventScrollReset: true });
    requestAnimationFrame(() => {
      if (id) list.current?.querySelector(`[data-message="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
      pane.current?.scrollTo(0, 0);
      if (focus) (pane.current?.querySelector<HTMLElement>("article") ?? list.current)?.focus({ preventScroll: true });
    });
  }
  function settle(item: ReadableNotification, move: Move) {
    order.current.push(item.id);
    const place = open.indexOf(item), rest = open.filter(wantsAnswer), next = rest.find(each => open.indexOf(each) > place) ?? rest.find(each => each !== item);
    void change(item.id, move);
    // After the last question comes nothing: what only tells something can wait until somebody opens it.
    go(next?.id ?? (phone ? undefined : item.id), true);
  }
  /** Takes the last one back that is still settled. */
  function back(id = order.current.filter(id => moves[id]).at(-1)) {
    if (!id) return;
    order.current = order.current.filter(each => each !== id);
    void change(id, null);
    go(id, true);
  }

  const reading = current && !current.readAt && (chosen || wantsAnswer(current)) ? current.id : undefined;
  useEffect(() => { if (reading) markRead(reading); }, [reading, markRead]);

  const keys = useEffectEvent((event: KeyboardEvent) => {
    const { target: from, key } = event;
    if (event.defaultPrevented || event.repeat && !/^(?:[jk]|Arrow)/.test(event.key) || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || from instanceof HTMLElement && (from.matches("input, textarea, select") || from.isContentEditable || from.closest("aside, [role=radiogroup], [role=menu]"))
      || document.querySelector("dialog[open], [role=dialog]:not(.ds-toast), [role=menu]")) return;
    if (key === "z") { event.preventDefault(); return back(); }
    if (!current) return;
    const place = all.indexOf(current), option = move ? undefined : current.ask?.options[Number(key) - 1], step = (by: number) => () => go(all[Math.max(0, Math.min(place + by, all.length - 1))]!.id, true);
    const act = key === "j" || key === "ArrowDown" ? step(1) : key === "k" || key === "ArrowUp" ? step(-1)
      : key === "o" ? beside?.toggle ?? (() => void navigate(target(current)))
      : move ? undefined : key === "l" && show === "now" ? () => settle(current, "later") : key === "e" ? () => settle(current, "done")
      : key === "r" ? () => pane.current?.querySelector("textarea")?.focus()
      : option ? () => settle(current, { option: option.id }) : undefined;
    if (!act) return;
    event.preventDefault();
    act();
  });
  useEffect(() => {
    const press = (event: KeyboardEvent) => keys(event);
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  const lists = !phone || !current, reads = !phone || Boolean(current);
  const tool = (label: string, shortcut: string, icon: React.ReactNode, act: Move) => <Tooltip label={t(label)} shortcut={shortcut}>
    <Button variant="ghost" size="sm" iconOnly aria-label={t(label)} onClick={() => settle(current!, act)}>{icon}</Button>
  </Tooltip>;
  return <>
    <AppHead title={lists ? t("Inbox") : <RouterLink href="/inbox" className="flex items-center gap-1.5 text-inherit no-underline"><ArrowLeft size={16} aria-hidden="true" />{t("Inbox")}</RouterLink>}
      count={lists && <ResultCount>{notifications.waiting || null}</ResultCount>}
      menu={lists && <span className="ms-2"><Segmented aria-label={t("Show")} value={show} onValueChange={next => { void navigate({ hash: "" }, { replace: true }); setShow(next as Show); }}
        options={[{ value: "now", label: t("Now") }, { value: "later", label: t("Later") }, { value: "done", label: t("Done") }]} /></span>}
      actions={reads && current && <>
        {!move && show === "now" && tool("Put off until tomorrow", "L", <Clock aria-hidden="true" />, "later")}
        {!move && tool("Close without an answer", "E", <Check aria-hidden="true" />, "done")}
        {beside ? <Tooltip label={t(looking ? "Hide artifact" : "Show artifact")} shortcut="O"><Button variant="ghost" size="sm" iconOnly aria-label={t("Show artifact")} aria-pressed={looking} onClick={beside.toggle}><PanelRight aria-hidden="true" /></Button></Tooltip>
          : <Tooltip label={t("Open artifact")} shortcut="O"><ButtonLink component={RouterLink} href={target(current)} variant="ghost" size="sm" iconOnly aria-label={t("Open artifact")}><ExternalLink aria-hidden="true" /></ButtonLink></Tooltip>}
      </>} />
    <div className="@container flex min-h-0 flex-1">
      {lists && <div ref={list} tabIndex={-1} aria-busy={busy} className={cn("grid min-w-0 content-start gap-4 overflow-auto px-2 py-3 outline-none", phone ? "flex-1" : "w-84 flex-none border-e border-border max-lg:w-72", shown && "@max-[68rem]:hidden" /* the message and its artifact need the room */)}>
        {failed && <Banner again={failed}>{t("Could not load the inbox.")}</Banner>}
        {!loaded && busy && <Waiting picture className="grid gap-12 px-3 pt-2" />}
        {groups.map((items, index) => items.length > 0 && <section key={index} className="grid gap-1" aria-label={t(index ? "Updates" : "Waiting for you")}>
          {show === "now" && <h2 className="m-0 px-3 pb-1 text-[13px]/[18px] font-medium text-muted-foreground sm:text-xs">{t(index ? "Updates" : "Waiting for you")}</h2>}
          <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-0.5 p-0">
            {items.map(item => <InboxRow key={item.id} item={item} me={me} current={item === current} move={moveOf(item)} problem={problems[item.id] ?? false} open={() => go(item.id)} back={moves[item.id] && (() => back(item.id))} />)}
          </ul>
        </section>)}
        {phone && loaded && !failed && !all.length && <EmptyState icon={<Inbox size={20} />} title={t(nothing[show])} />}
        {more && <Button className="mx-auto" busy={busy} onClick={more}>{t("Load more")}</Button>}
      </div>}
      {reads && <div ref={pane} className={cn("overflow-auto", shown ? "w-1/3 max-w-lg min-w-88 flex-none" : "min-w-0 flex-1")}>
        {current ? <InboxMessage key={current.id} item={current} me={me} href={target(current)} Link={Link} beside={beside} move={move} problem={problems[current.id] ?? false}
          draft={drafts[current.id] ?? ""} setDraft={text => setDrafts(old => ({ ...old, [current.id]: text }))} settle={move => settle(current, move)} back={moves[current.id] && (() => back(current.id))} />
          : loaded && !failed && <EmptyState icon={<Inbox size={20} />} title={t(nothing[show])} />}
      </div>}
      {shown && <InboxArtifact key={shown.slug + shown.versionId} {...shown} title={current!.siteTitle} href={target(current!)} />}
    </div>
  </>;
}
