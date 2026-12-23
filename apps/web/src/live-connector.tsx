import { Fragment, useId, useState, type FormEvent } from "react";
import { isShortConnectorInterval, LIVE_MODEL_DAILY_LIMITS } from "@reslope/contracts/capabilities";
import { cn } from "@reslope/ui/cn";
import { Banner, Button, Checkbox, Input, useConfirm } from "@reslope/ui/design";
import { relTime } from "@reslope/ui/rel-time";
import { useUi } from "@reslope/ui/runtime";
import { authorizationPage, hostQuestion, intervalLabel, keyAdvice, oauthFor, requestRows, runProblem, runsModel, serviceName, wordsFor, type LiveConnector, type Note } from "./live-view";
import { panelNote } from "./reader-panel";
import type { useConnectors } from "./use-connectors";

const connectorClass = "reader-live-connector [.reader-live-connector+&]:mt-6 [.reader-live-connector+&]:border-t [.reader-live-connector+&]:border-border [.reader-live-connector+&]:pt-4";
const small = "text-[13px]/[18px] sm:text-xs/4";
const noteClass = cn(panelNote, small);
const actionsClass = "mt-3 flex flex-wrap gap-2";
const dotColors = { needs_key: "bg-muted-foreground", testing: "bg-warning", needs_approval: "bg-warning", live: "bg-success", stopped: "bg-destructive" };
const rowClass = "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-border py-2 not-last:border-b not-last:[border-bottom-style:dashed]";
const valueClass = cn("m-0 text-end text-(--color-text-secondary) wrap-anywhere", small);

const RUN_CHECKS = 15, RUN_CHECK_MS = 2000;
export type Action = "save" | "run" | "remove" | "approve" | "connect";
export type Busy = { name: string; action: Action };

/** One connector: what it runs and for whom, and what its owner can do about it. Only one action runs at a time in the panel. */
export function Connector({ connector, declarationHash, viewerId, busy, setBusy, load, send, onConnect, onLater }: {
  connector: LiveConnector;
  declarationHash: string;
  viewerId: string | null;
  busy?: Busy;
  setBusy: (busy?: Busy) => void;
  onConnect: () => void;
  onLater: () => void;
} & Pick<ReturnType<typeof useConnectors>, "load" | "send">) {
  const { t, locale } = useUi();
  const { confirm } = useConfirm();
  const titleId = useId();
  const [note, setNote] = useState<Note>();
  const [testing, setTesting] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirmed, setConfirmed] = useState<string>();
  const { name, declaration, host, addedAt, lastRunAt, lastResult } = connector;
  const state = testing ? "testing" : connector.state;
  const service = serviceName(connector), words = wordsFor(declaration), oauth = oauthFor(declaration), model = runsModel(declaration);
  const question = hostQuestion(connector, declarationHash), hostConfirmed = !question || confirmed === question;
  const terms = { declarationHash, ...(question && { confirmedHost: host }) };
  const pending = busy?.name === name ? busy.action : undefined;

  async function act(action: Action, work: () => Promise<Note | undefined>) {
    if (busy) return;
    setBusy({ name, action });
    setNote(undefined);
    try { setNote(await work()); }
    catch { setNote({ tone: "danger", text: t("Could not reach the server. Try again.") }); }
    finally { setBusy(undefined); }
  }
  /** Reads the connector again after a change. */
  async function reread(): Promise<{ now?: LiveConnector; unread?: Note }> {
    const status = await load();
    return status ? { now: status.connectors.find(item => item.name === name) } : { unread: { tone: "danger", text: t("Could not load the Live status.") } };
  }
  async function refusal({ status }: Response, otherwise: string): Promise<Note | undefined> {
    if (status === 409 || status === 404) await load();
    if (status === 404) return;
    if (status === 409) return { tone: "warning", text: t("This connector changed while the panel was open. Check it and try again.") };
    return { tone: "danger", text: status === 401 || status === 403 ? t("Only the owner, signed in with a browser, can do this.") : t(otherwise) };
  }
  async function run(test: boolean): Promise<Note | undefined> {
    const response = await send(name, "run", "POST");
    const problem = runProblem(response.status, response.headers.get("retry-after"), connector, test, t);
    if (problem?.tone === "danger" || !problem) {
      let status = await load();
      // An accepted run is still going: wait until its result is recorded.
      for (let check = 0; response.status === 202 && check < RUN_CHECKS && status?.connectors.find(item => item.name === name)?.lastRunAt === lastRunAt; check++) {
        await new Promise(resolve => setTimeout(resolve, RUN_CHECK_MS));
        status = await load();
      }
    }
    return problem;
  }
  const saveKey = (key: string) => act("save", async () => {
    const response = await send(name, "secret", "PUT", { key, ...terms });
    if (response.status === 400) return { tone: "danger", text: t("The key needs at least 16 characters and no line breaks. Paste it again.") };
    if (response.status === 503) return { tone: "danger", text: t("This server cannot store keys yet. Ask an operator to set up key storage.") };
    if (!response.ok) return refusal(response, "Could not save the key. Paste it again.");
    setReplacing(false);
    setConfirmed(undefined);
    setTesting(!model);
    try {
      const { now, unread } = await reread();
      return !model && now?.state === "live" ? await run(true) : unread;
    } finally { setTesting(false); }
  });
  const end = () => act("remove", async () => {
    if (!await confirm({ title: t(words.endTitle, { service }), description: t(words.endDetail), confirmLabel: t(words.end), danger: true })) return;
    const response = await send(name, "secret", "DELETE");
    if (!response.ok) return refusal(response, words.endFailed);
    setReplacing(false);
    await load();
    return { tone: "neutral", text: t(words.ended) };
  });
  const connect = ({ provider, failed, unavailable }: NonNullable<typeof oauth>) => {
    onConnect();
    return act("connect", async () => {
      const response = await send(name, provider, "POST", { declarationHash });
      if (!response.ok) return refusal(response, response.status === 503 ? unavailable : failed);
      const page = authorizationPage((await response.json()).authorizationUrl, provider);
      if (!page) return { tone: "danger", text: t(failed) };
      window.location.assign(page);
    });
  };
  const approve = () => act("approve", async () => {
    const response = await send(name, "approve", "POST", terms);
    if (!response.ok) return refusal(response, "Could not approve the change. Try again.");
    setConfirmed(undefined);
    const { now, unread } = await reread();
    return now?.state === "live" && !model ? run(false) : unread;
  });

  const approving = state === "needs_approval", settled = state === "live" || state === "stopped";
  const asksKey = !oauth && (state === "needs_key" || (replacing && settled)), reviewing = asksKey || approving;
  const date = (options: Intl.DateTimeFormatOptions, value: number) => new Intl.DateTimeFormat(locale, options).format(value);
  const stoppedAt = lastRunAt === null ? null : date({ hour: "numeric", minute: "2-digit" }, lastRunAt);
  const banners: Record<typeof state, Note> = {
    needs_key: { tone: "warning", text: t(words.needed) },
    testing: { tone: "neutral", text: t("Key sealed. Running each request once…") },
    live: { tone: "success", text: t("Live. This artifact updates itself.") },
    needs_approval: { tone: "warning", text: t(words.changed) },
    stopped: { tone: "danger", text: stoppedAt ? t("Stopped at {time}. The page shows the data it already has.", { time: stoppedAt }) : t("Stopped. The page shows the data it already has.") },
  };
  const added = addedAt !== null && t(connector.addedBy && connector.addedBy === viewerId ? "added {date} by you" : "added {date}", { date: date({ day: "numeric", month: "short" }, addedAt) });
  const destination = oauth ? host : state === "needs_key" ? t("The key will be sent only to {host}.", { host }) : approving ? t("Sent only to {host}.", { host })
    : [connector.hint && t("Key •••• {hint}", { hint: connector.hint }), added, state === "live" && t("sent only to {host}", { host })].filter(Boolean).join(" · ");
  const lastRun = lastRunAt === null ? t("Not run yet")
    : [relTime(lastRunAt, t, locale), lastResult === "budget_paused" ? t("Daily limit reached. Runs resume after midnight UTC.") : lastResult].filter(Boolean).join(" · ");
  const fact = (label: string, value: string, detail = false) => <div className={rowClass}><dt className="wrap-anywhere">{t(label)}</dt><dd className={cn(valueClass, detail && "whitespace-pre-wrap")}>{value}</dd></div>;
  const endButton = <Button disabled={Boolean(busy)} onClick={() => void end()}>{t(words.end)}</Button>;

  return <section className={connectorClass} data-state={state} aria-labelledby={titleId}>
    <Banner tone={banners[state].tone} announce="polite">{banners[state].text}</Banner>
    <h3 id={titleId} className="mt-4! mb-0.5! flex items-center gap-2"><span className={cn("size-2 flex-none rounded-full forced-color-adjust-none forced-colors:bg-current", dotColors[state])} aria-hidden="true" />{name === declaration.type ? service : `${service} · ${name}`}</h3>
    {destination && <p className={cn(noteClass, "mb-3")}>{destination}</p>}
    {approving && <p className={panelNote}>{t("It will now run:")}</p>}
    <dl className="mt-0 mb-3">
      {reviewing && declaration.type === "posthog" && fact("PostHog project", declaration.project)}
      {reviewing && declaration.type === "http" && declaration.auth && <>
        {fact("Key header", declaration.auth.header)}
        {declaration.auth.prefix && fact("Key prefix", declaration.auth.prefix, true)}
      </>}
      {requestRows(declaration, t).map(({ name: request, label, into, details }, index) => <Fragment key={request}>
        <div className={rowClass}>
          <dt className="wrap-anywhere">{label}</dt>
          <dd className={valueClass}>
            {testing ? t("running…") : t("{every} → {into}", { every: intervalLabel(declaration.every, t), into })}
            {index === 0 && isShortConnectorInterval(declaration.every) &&
              <p className={noteClass}>{t("Use 10 minutes or longer when possible. Refresh on demand when you need newer data. Frequent runs add load to the provider and the server.")}</p>}
          </dd>
        </div>
        {(reviewing || oauth) && details.map(([detail, value]) => <div key={detail} className={rowClass}><dt className="wrap-anywhere">{detail}</dt><dd className={cn(valueClass, "whitespace-pre-wrap")}>{value}</dd></div>)}
      </Fragment>)}
      {settled && fact("Last run", lastRun)}
      {model && fact("Daily model budget", t("{calls} calls and {tokens} tokens", LIVE_MODEL_DAILY_LIMITS))}
      {state === "stopped" && fact("Reason", oauth && lastResult === "key_refused" ? t(oauth.expired) : connector.stoppedReason ?? t("Not recorded"))}
      {!testing && fact(state === "needs_key" ? "Who will see the results" : "Who sees the results", t("Everyone who can open this artifact"))}
    </dl>
    {approving && <p className={noteClass}>{t("The page keeps showing the data it already has. Nothing runs until you decide.")}</p>}
    {reviewing && question && <>
      <p className={noteClass}>{t("{host} receives your key and supplies the data your readers see.", { host })}</p>
      <label className={cn("flex cursor-pointer items-center gap-2", small)}>
        <Checkbox checked={hostConfirmed} onChange={event => setConfirmed(event.target.checked ? question : undefined)} />
        {t("I confirm that {host} issued this key.", { host })}
      </label>
    </>}
    {asksKey && <>
      <KeyForm name={name} service={service} saving={pending === "save"} locked={Boolean(pending)} ready={!busy && hostConfirmed}
        saveLabel={t(model ? "Save key" : "Save and test")} onSave={saveKey} onCancel={state === "needs_key" ? undefined : () => setReplacing(false)} />
      <p className={noteClass}>{t(keyAdvice(declaration))} {t("After saving, nobody can read the key back, you included.")}</p>
    </>}
    {oauth && !approving && <p className={noteClass}>{t(oauth.scope)}</p>}
    {note && <div className="mt-3"><Banner tone={note.tone} announce={note.tone === "danger" ? "assertive" : "polite"}>{note.text}</Banner></div>}
    {(oauth ? !approving : settled && !asksKey) && <div className={actionsClass}>
      {state === "live" && <Button disabled={Boolean(busy)} onClick={() => void act("run", () => run(false))}>{t(pending === "run" ? "Running…" : "Run now")}</Button>}
      <Button variant={state === "live" ? undefined : "primary"} disabled={Boolean(busy)} onClick={() => { if (oauth) void connect(oauth); else setReplacing(true); }}>
        {t(!oauth ? "Replace key" : pending === "connect" ? "Connecting…" : state === "needs_key" ? oauth.connect : oauth.reconnect)}</Button>
      {(!oauth || addedAt !== null) && endButton}
    </div>}
    {approving && <div className={actionsClass}>
      <Button variant="primary" disabled={Boolean(busy) || !hostConfirmed} onClick={() => void approve()}>
        {t(pending === "approve" ? "Approving…" : addedAt !== null && !model ? "Approve and run" : "Approve")}</Button>
      {oauth && addedAt !== null && endButton}
      <Button disabled={Boolean(busy)} onClick={onLater}>{t("Not now")}</Button>
    </div>}
  </section>;
}

/** Holds a key only while it is being typed: saving and cancelling both forget it. */
function KeyForm({ name, service, saving, locked, ready, saveLabel, onSave, onCancel }: {
  name: string; service: string; saving: boolean; locked: boolean; ready: boolean; saveLabel: string; onSave: (key: string) => Promise<void>; onCancel?: () => void;
}) {
  const { t } = useUi();
  const [key, setKey] = useState("");
  const label = t("{service} key", { service });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!key.trim() || !ready) return;
    setKey("");
    void onSave(key);
  }
  return <form className="mt-3 mb-2 flex flex-wrap gap-2" onSubmit={submit}>
    <Input className="w-auto min-w-0 flex-[1_1_12rem]" type="password" name={`live-key-${name}`} autoComplete="off" spellCheck={false} aria-label={label} placeholder={label} value={key} disabled={locked}
      onChange={event => setKey(event.target.value)} />
    <Button type="submit" variant="primary" disabled={!ready || !key.trim()}>{saving ? t("Saving…") : saveLabel}</Button>
    {onCancel && <Button onClick={onCancel}>{t("Cancel")}</Button>}
  </form>;
}
