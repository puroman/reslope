import { Check, CloudOff, Link2, LogIn, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Banner, Button, ButtonLink, Dialog, Input, Skeleton, ToastProvider, ToastViewport, useToast } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { hint } from "./classes";
import { copyText } from "./copy-text";
import ShareLink from "./share-link";
import { accessAudience, canStopSharing, shareClipboardText } from "./share-model";
import SharePeople from "./share-people";
import { question, type Ask } from "./share-question";
import { comparesSharing, sharingRequest, unanswered } from "./sharing-request";
import { useSharing } from "./use-sharing";

type Props = {
  slug: string;
  artifactTitle: string;
  anchor: HTMLElement;
  onClose: () => void;
  /** The separate link through which the reader came. Only its own address is offered. */
  independent?: { path: string; label: string };
  linkPath?: string;
  refresh: () => void;
};
export default function SharePanel(props: Props) {
  return <ToastProvider><ShareDialog {...props} /></ToastProvider>;
}

/** The dialog for one artifact: its people and its link. It opens nothing else; a question replaces what it shows. */
function ShareDialog({ slug, artifactTitle: title, anchor, onClose, independent, linkPath, refresh }: Props) {
  const { t, locale, path } = useUi(), audience = useAudienceText(), toast = useToast();
  const [open, setOpen] = useState(true);
  const [reason, setReason] = useState("");
  const [asked, setAsked] = useState<{ ask: Ask; revision: number; done?: boolean } | null>(null);
  const [refused, setRefused] = useState(false);
  const [copied, setCopied] = useState<string | false | null>(null);
  const searchRef = useRef<HTMLInputElement>(null), cancelRef = useRef<HTMLButtonElement>(null), body = useRef<HTMLDivElement>(null);
  const controller = useSharing(slug, open && !independent, reason, refresh);
  const { sharing, status, load, write, asksPasscode } = controller;
  const panel = sharing?.panel, link = sharing?.link, saving = status === "saving";

  // A question about settings that changed elsewhere goes away, and an answered one stays until the new settings are here.
  const ask = asked && link && asked.revision === link.revision && !(asked.done && status === "ready") ? asked.ask : null;
  const asking = ask && sharing && link ? question(ask, { panel: sharing.panel, link }, title, { t, locale, audience }) : null;
  const lastAsked = useRef<Ask>(null);
  useEffect(() => {
    if (ask) { lastAsked.current = ask; cancelRef.current?.focus(); return; }
    if (!lastAsked.current || status !== "ready") return;
    const from = body.current?.querySelector<HTMLElement>(`[data-ask="${lastAsked.current.kind}"]`) ?? body.current?.querySelector<HTMLElement>('[data-ask="audience"]');
    lastAsked.current = null;
    (from?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? from)?.focus({ preventScroll: true });
  }, [ask, status]);

  function start(next: Ask) {
    if (!link || controller.isWriting()) return;
    setRefused(false);
    setCopied(null);
    setAsked({ ask: next, revision: link.revision });
    // Names exactly those who have access now.
    if (next.kind === "stop") void load();
  }
  function dismiss() {
    setAsked(null);
    // The refused change may have arrived all the same.
    if (refused) void load();
    setRefused(false);
  }
  async function confirm() {
    if (!ask || !link || !asked || status !== "ready") return;
    setRefused(false);
    try {
      await write(async (request, site) => {
        const put = (to: string, change: object) => sharingRequest(request, `${site}/${to}`, { method: "PUT", body: change });
        const expectedRevision = link.revision;
        if (ask.kind === "audience") return put("main-sharing", { action: "custom", expectedRevision, policy: { ...link.policy, audience: ask.to } });
        // The server then refuses if the change no longer means what the question said.
        if (ask.kind === "viewers") return put("sharing", { viewerAccess: ask.to, ...await comparesSharing(request) && { expectedRevision } });
        const follow = ask.kind === "follow" && link.follow;
        return put("main-sharing", { action: ask.kind, expectedRevision, ...follow && await comparesSharing(request) && {
          expectedFollow: { policy: follow.policy, source: follow.source, sourceId: follow.sourceId } } });
      });
      setAsked({ ...asked, done: true });
      toast.add({ type: "success", title: t(ask.kind === "stop" ? "Sharing stopped" : ask.kind === "reset-passcode" ? "New passcode is ready" : "Sharing settings updated") });
    } catch (error) { if (unanswered(error)) setAsked(null); else setRefused(true); }
  }

  const known = panel && accessAudience(link?.policy ?? panel), passcode = link?.policy.audience === "passcode" ? link.passcode : null;
  // An address that is known to ask for a passcode is never copied without it, also not during a refresh or after a failed one.
  const copyDisabled = asksPasscode && (status !== "ready" || !passcode);
  const address = shareClipboardText(new URL(path(independent?.path ?? linkPath ?? `/s/${encodeURIComponent(slug)}`), window.location.origin).href, passcode, t("Passcode"));
  const copyNote = passcode ? "Link and passcode copied." : independent || (known && known !== "passcode") ? "Link copied"
      : known ? "Link copied. People also need the passcode." : "Link copied. If it asks for a passcode, send that too.";
  const footer = asking ? <>
    <Button ref={cancelRef} disabled={saving} onClick={dismiss}>{t("Cancel")}</Button>
    <Button variant={asking.danger ? "danger" : "primary"} disabled={status !== "ready"} onClick={() => void confirm()}>{saving ? t("Saving…") : refused ? t("Try again") : asking.confirm}</Button>
  </> : <>
    <div className="flex w-full flex-wrap items-center gap-2">
      <p className="unified-footer-status m-0 w-full text-sm/5 empty:hidden" role="status">{copied === false ? t("Automatic copy failed. Select and copy the address below.") : copied && t(copied)}</p>
      {copied === false && !copyDisabled && <Input aria-label={t("Artifact link")} value={address} readOnly onFocus={event => event.currentTarget.select()} />}
      {link && canStopSharing(link) && <Button variant="ghost" className="-ms-2.5 text-(--color-text-secondary)" disabled={saving} onClick={() => start({ kind: "stop" })}>{t("Stop all sharing")}</Button>}
      <Button className="sharing-copy-button ms-auto" variant="primary" disabled={copyDisabled} onClick={() => void copyText(address).then(done => setCopied(done && copyNote))}>
        {copied ? <Check size={16} /> : <Link2 size={16} />}{t(passcode ? "Copy link and passcode" : "Copy link")}
      </Button>
    </div>
    <ToastViewport className="unified-share-toasts max-sm:top-[max(1rem,env(safe-area-inset-top,0px))] max-sm:bottom-auto" />
  </>;

  return <Dialog open={open} placement="top" className={cn("unified-share sm:w-[min(30rem,100%)]", !asking && "[&_.ds-dialog-title]:truncate")} closeDisabled={saving}
    title={asking ? asking.heading : t("Share “{title}”", { title })} footer={footer}
    onOpenChange={next => { if (next || saving) return; if (ask) dismiss(); else setOpen(false); }}
    onOpenChangeComplete={next => { if (!next) onClose(); }}
    finalFocus={() => anchor.isConnected ? anchor : document.querySelector<HTMLElement>("h1[tabindex]") ?? true}>
    {asking && <>
      <p className="m-0 text-(--color-text-secondary)">{asking.text}</p>
      {refused && <Banner tone="danger" announce="assertive">{t("Could not update permissions. Current settings remain in effect.")}</Banner>}
    </>}
    <div ref={body} className={asking ? "hidden" : "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"} aria-busy={status === "loading"}>
      {independent ? <div><b className="font-medium">{independent.label}</b><p className={hint}>{t("Copying shares this link's access only.")}</p></div>
        : status === "failed" ? <div className="grid justify-items-center gap-2 py-6 text-center" role="alert">
          <CloudOff size={20} aria-hidden="true" className="text-muted-foreground" />
          <b className="font-medium">{t("Access unavailable")}</b>
          <p className={hint}>{t("It changed elsewhere or couldn't be loaded. Try again to see who can open this artifact.")}</p>
          <Button variant="primary" onClick={() => { setAsked(null); setRefused(false); void load(); }}>{t("Try again")}</Button>
        </div> : !panel ? <div className="grid gap-3" role="status">
          <p className={hint}>{t("Checking who can open this…")}</p>
          <Skeleton width="60%" /><Skeleton width="80%" /><Skeleton width="60%" />
        </div> : <>
          {panel.requiresManagementReason && <Reason reason={reason} onReason={setReason} />}
          {!panel.viewerId ? <Banner icon={<LogIn />} actions={<ButtonLink size="sm" target="_blank" rel="noopener noreferrer"
            href={path(`/api/auth/login?return_to=${encodeURIComponent(path(window.location.pathname + window.location.search))}`)}>{t("Sign in")}</ButtonLink>}>
            {t("Sign in to add people or change link access.")}
          </Banner> : !panel.canManageMembers && !panel.canManageSharing && !panel.requiresManagementReason && <Banner icon={<ShieldCheck />}>
            {panel.owner ? t("Only {owner} and people who can edit or manage it can add people or change link access.", { owner: audience.subject({ person: panel.owner, subject: { type: "user" }, subjectName: null }) })
              : t("Only the owner and people who can edit or manage it can add people or change link access.")}
          </Banner>}
          <SharePeople panel={panel} controller={controller} searchRef={searchRef} onStart={() => setCopied(null)} />
          <ShareLink panel={panel} link={link ?? null} onAsk={start} />
        </>}
    </div>
  </Dialog>;
}

/** A workspace administrator says once why they change someone else's artifact. */
function Reason({ reason, onReason }: { reason: string; onReason: (reason: string) => void }) {
  const { t } = useUi(), [draft, setDraft] = useState("");
  return <Banner title={t("Managing as workspace administrator")} icon={<ShieldCheck />}>
    {reason ? t("Recorded with each change: {reason}", { reason }) : <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); onReason(draft.trim()); }}>
      <Input value={draft} maxLength={500} onChange={event => setDraft(event.target.value)} aria-label={t("Reason for this change")} placeholder={t("Reason, recorded with each change")} />
      <Button type="submit" size="sm" disabled={!draft.trim()}>{t("Use reason")}</Button>
    </form>}
  </Banner>;
}
