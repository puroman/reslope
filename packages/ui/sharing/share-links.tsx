import { ChevronDown, Loader2, Plus, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Visibility } from "@reslope/contracts/shares";
import { Banner, Button, useConfirm } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { disclosure, hint, list as listClass, stack } from "./classes";
import { useLinkChoices } from "./link-settings";
import NewLinkDialog, { NEW_LINK, type NewLink, type Version } from "./new-link-dialog";
import ShareLinkCard, { useLinkName } from "./share-link-card";
import { expiryChoiceOf, expiryDaysFor, expiryText, invitation, needsPrivateNudge, personLabel, shareSettingsPatch,
  type PickedPerson, type ShareListItem, type ShareSettings } from "./share-model";
import ShareSaveDialog, { type SettingChange } from "./share-save-dialog";
import { failureText, sharingRequest } from "./sharing-request";

type Minted = { share: ShareListItem; passcode?: string | null };
type Review = { share: ShareListItem; revoke: boolean };
const conflicts: Record<string, string> = {
  share_revoked: "This link has been revoked. Create a new link to share again.",
  share_revision_conflict: "This link changed. Review the refreshed settings before saving again.",
};
const isDraft = (link: NewLink) => JSON.stringify({ ...link, label: link.label.trim() }) !== JSON.stringify(NEW_LINK);

export default function ShareLinks({ slug, visibility, managedRequest: request, initialCreating, onDirtyChange, onRequestPrivate }: {
  slug: string;
  visibility: Visibility;
  managedRequest: typeof fetch;
  initialCreating: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onRequestPrivate: () => void;
}) {
  const { t } = useUi(), { confirm } = useConfirm();
  const { modes, policies, expiries } = useLinkChoices(), linkName = useLinkName();
  const [list, setList] = useState<{ shares: ShareListItem[]; now: number } | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [newLink, setNewLink] = useState<NewLink | null>(initialCreating ? NEW_LINK : null);
  const [drafts, setDrafts] = useState<Record<string, Partial<ShareSettings>>>({});
  const [review, setReview] = useState<Review | null>(null);
  const [passcodes, setPasscodes] = useState<Record<string, string>>({});
  const [note, setNote] = useState<{ id: string; kind: "created" | "saved" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const site = `/api/v1/artifacts/${encodeURIComponent(slug)}`, endpoint = `${site}/shares`;
  const { shares, now } = list ?? { shares: [], now: 0 };

  const load = useCallback(async () => {
    try {
      const { shares } = await sharingRequest<{ shares: ShareListItem[] }>(request, endpoint);
      setList({ shares, now: Date.now() });
      return true;
    } catch (failure) {
      setError(t(failureText(failure)));
      return false;
    }
  }, [endpoint, request, t]);
  useEffect(() => { void (async () => { await load(); })(); }, [load]);
  useEffect(() => {
    sharingRequest<{ versions: Version[] }>(request, `${site}/versions`).then(answer => setVersions(answer.versions), () => {});
  }, [request, site]);

  const patchOf = (share: ShareListItem) => shareSettingsPatch(share, drafts[share.id] ?? {}, now);
  const dirty = Boolean(newLink && isDraft(newLink)) || shares.some(share => Object.keys(patchOf(share)).length > 0);
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function run(change: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await change(); }
    catch (failure) { setError(t(failureText(failure))); }
    finally { setBusy(false); }
  }
  function reload() {
    window.dispatchEvent(new CustomEvent("reslope:shares-changed", { detail: { slug } }));
    return load();
  }
  const forgetDraft = (id: string) => setDrafts(({ [id]: _, ...others }) => others);
  const keepPasscode = ({ share, passcode }: Minted) => { if (passcode) setPasscodes(known => ({ ...known, [share.id]: passcode })); };

  const create = ({ mode, policy, expiry, label, versionId, people }: NewLink) => run(async () => {
    const minted = await sharingRequest<Minted>(request, endpoint, {
      method: "POST", body: { mode, policy, versionId: versionId || null, label: label.trim() || null, expiresInDays: expiryDaysFor(expiry) },
    });
    const { id } = minted.share, missed: PickedPerson[] = [];
    if (policy === "people") for (const person of people) {
      await sharingRequest(request, `${endpoint}/${id}/grants`, { method: "POST", body: invitation(person) }).catch(() => missed.push(person));
    }
    keepPasscode(minted);
    setNote({ id, kind: "created" });
    setNewLink(null);
    await reload();
    requestAnimationFrame(() => document.getElementById(`share-card-${id}`)?.scrollIntoView({ block: "nearest" }));
    if (missed.length) setError(t("The link was created, but these people could not be added to the list: {names}", { names: missed.map(person => personLabel(person, t)).join(", ") }));
  });
  const applyReview = ({ share, revoke }: Review) => run(async () => {
    const link = `${endpoint}/${share.id}`;
    let conflict: string | undefined;
    try {
      if (revoke) await sharingRequest(request, link, { method: "DELETE" });
      else keepPasscode(await sharingRequest<Minted>(request, link, { method: "PATCH", body: { ...patchOf(share), expectedRevision: share.revision } }));
    } catch (failure) {
      conflict = conflicts[(failure as { code?: string }).code ?? ""];
      if (!conflict) throw failure;
    }
    setReview(null);
    forgetDraft(share.id);
    setNote(null);
    const loaded = await reload();
    if (conflict) setError(t(conflict));
    else if (loaded && !revoke) setNote({ id: share.id, kind: "saved" });
  });
  async function cancelNew() {
    if (newLink && isDraft(newLink) && !await confirm({ title: t("Discard this new link draft? No link will be created.") })) return;
    setNewLink(null);
  }
  function startReview(share: ShareListItem, revoke: boolean) {
    setError(null);
    setReview({ share, revoke });
  }

  function changesOf(share: ShareListItem): SettingChange[] {
    const { label, policy, mode, expiry, people } = drafts[share.id] ?? {}, patch = patchOf(share);
    const names = (list: PickedPerson[] = []) => list.map(person => personLabel(person, t)).join(", ") || t("Nobody");
    const changes: (SettingChange | false | undefined)[] = [
      patch.label !== undefined && [t("Link name"), linkName(share), linkName({ ...share, label: label ?? null })],
      patch.policy && policy && [t("Who can open"), policies[share.policy], policies[policy]],
      patch.mode && mode && [t("Link permissions"), modes[share.mode], modes[mode]],
      patch.expiresInDays !== undefined && [t("Expiry"), expiryText(share.expiresAt, now, t), expiries[expiry ?? expiryChoiceOf(share.expiresAt, now)]],
      patch.grants && [t("Invited people"), names(share.grants), names(people)],
    ];
    return changes.filter(change => Array.isArray(change));
  }
  function reviewDialog({ share, revoke }: Review) {
    const patch = patchOf(share), changes = revoke ? [] : changesOf(share);
    const notes = revoke ? ["Links already sent out will stop working immediately. This cannot be undone."]
      : changes.length === 1 && patch.label !== undefined ? ["Only the name changes. The link address and access permissions stay the same."] : [
        patch.policy === "public" ? "Anyone who has this link will be able to open it without signing in."
          : "The existing link will use these new settings. Some previous visitors may lose access or need to verify their identity again.",
        "To keep the original audience's access unchanged, create a separate link instead.",
        ...patch.expiresInDays === undefined ? [] : ["The new expiry starts when you save."],
      ];
    return <ShareSaveDialog title={t(revoke ? "Revoke share link" : "Confirm sharing changes")} label={linkName(share)} changes={changes} notes={notes.map(note => t(note))}
      confirmLabel={t(revoke ? "Revoke" : "Confirm and save")} cancelLabel={t(revoke ? "Cancel" : "Continue editing")}
      busy={busy} error={error} onConfirm={() => void applyReview({ share, revoke })} onClose={() => setReview(null)} />;
  }
  const card = (share: ShareListItem) => <ShareLinkCard key={share.id} share={share} now={now} busy={busy} draft={drafts[share.id] ?? {}}
    passcode={passcodes[share.id]} note={note?.id === share.id ? note.kind : undefined}
    version={share.versionId && (versions.find(({ id }) => id === share.versionId)?.number ?? share.versionId)}
    onEdit={change => {
      setNote(shown => shown?.kind === "saved" ? null : shown);
      setDrafts(all => ({ ...all, [share.id]: { ...all[share.id], ...change } }));
    }}
    onDiscard={() => forgetDraft(share.id)} onSave={() => startReview(share, false)} onRevoke={() => startReview(share, true)} />;
  const active = shares.filter(share => share.status === "live"), ended = shares.filter(share => share.status !== "live");

  return <section className={cn("share-sec gap-3 wrap-anywhere", stack)}>
    {review && reviewDialog(review)}
    <p className={hint}>{t("Create a separate link for each audience, with its own permissions and expiry.")}</p>
    {needsPrivateNudge(visibility, shares) && <div className="flex items-start gap-3" role="status">
      <ShieldAlert size={16} aria-hidden="true" className="mt-2.5 flex-none text-warning-foreground sm:mt-2" />
      <details className="min-w-0 flex-1">
        <summary className={disclosure}>{t("The site address is still public")}<ChevronDown size={14} aria-hidden="true" /></summary>
        <p className={cn(hint, "mb-2")}>{t("This site can still be opened directly at /s/{slug} — anyone with the site address bypasses the share policies below. Set visibility to \"Private\", otherwise these restricted shares are only decorative.", { slug })}</p>
        <Button size="sm" onClick={onRequestPrivate}>{t("Review site visibility")}</Button>
      </details>
    </div>}
    {error && !newLink && <Banner tone="danger" announce="assertive">{error}</Banner>}
    <Button size="sm" className="justify-self-start" disabled={newLink !== null} onClick={() => { setError(null); setNewLink(NEW_LINK); }}><Plus size={16} /> {t("New share link")}</Button>
    {newLink && <NewLinkDialog link={newLink} versions={versions} busy={busy} error={error} onChange={setNewLink}
      onCreate={() => void create(newLink)} onClose={() => void cancelNew()} />}
    {!list ? !error && <p className={cn(hint, "flex items-center gap-2")} role="status"><Loader2 size={14} className="spin" aria-hidden="true" />{t("Loading…")}</p>
      : shares.length === 0 ? <p className={hint}>{t("No share links yet.")}</p> : <>
        <ul className={cn("share-links", listClass)}>{active.map(card)}</ul>
        {ended.length > 0 && <details className="share-history min-w-0">
          <summary className={disclosure}><span>{t("Expired and revoked links")} ({ended.length})</span><ChevronDown size={14} aria-hidden="true" /></summary>
          <ul className={cn("share-links", listClass)}>{ended.map(card)}</ul>
        </details>}
      </>}
  </section>;
}
