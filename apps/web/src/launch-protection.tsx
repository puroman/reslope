import { useEffect, useState, type ReactNode } from "react";
import { removeProtectedSaves, type SaveProtection } from "@reslope/artifact-host";
import type { ArtifactMetadata } from "@reslope/contracts/browser";
import { Button, Field, FocusCard, Input } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { prepareCopy, savedCopy, sessionMarker, shortcut, unlockCopy } from "./launch-copy";

type Saved = NonNullable<Awaited<ReturnType<typeof savedCopy>>>;

function Passphrase({ create, run }: { create?: boolean; run: (phrase: string) => Promise<void> }) {
  const { t } = useUi();
  const [busy, wait] = useState(false), [error, fail] = useState(false);
  const [phrase, change] = useState("");
  return <form className="grid gap-3" onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    wait(true);
    fail(false);
    try { await run(phrase); }
    catch { fail(true); }
    finally { change(""); wait(false); }
  }}>
    <Field label={t("Offline passphrase")} hint={create && t("Choose at least 12 characters. You’ll need this passphrase to recover drafts and sync.")}>
      <Input type="password" autoComplete="off" value={phrase} onChange={event => change(event.target.value)} maxLength={256} />
    </Field>
    <Button type="submit" disabled={busy || phrase.trim().length < 12} busy={busy}>{create ? t("Save offline copy") : t("Unlock and sync")}</Button>
    {error && <span role="alert">{create ? t("Could not save this app. Check access and browser storage.") : t("Could not unlock. Check the passphrase and account.")}</span>}
  </form>;
}

export function OfflineSetup({ artifact, checks, enabled }: {
  artifact: ArtifactMetadata; checks: Set<string>; enabled: (protection: SaveProtection) => void;
}) {
  const { t } = useUi();
  const [open, show] = useState(false), [saved, done] = useState(false);
  if (artifact.kind !== "single" || !window.isSecureContext || !navigator.serviceWorker || !crypto.subtle) return null;
  if (saved) return <span role="status">{t("Offline copy saved")}</span>;
  if (!open) return <Button onClick={() => show(true)}>{t("Enable offline access")}</Button>;
  return <>
    <p>{t("Keep an encrypted copy in this browser. Anyone with the passphrase can open it offline until this browser learns about an access change. This starts a separate set of drafts.")}</p>
    <Passphrase create run={async phrase => {
      const { address } = shortcut();
      const record = await prepareCopy(artifact, phrase, checks);
      const { protection } = await unlockCopy(record, phrase, address, sessionMarker());
      enabled(protection);
      done(true);
    }} />
  </>;
}

/** Only the authenticated, matching online reader may offer to resume the encrypted queue. */
export function ProtectedLaunch({ artifact, children }: {
  artifact: ArtifactMetadata; children: (key?: SaveProtection, setup?: ReactNode, checks?: Set<string>) => ReactNode;
}) {
  const { t } = useUi();
  const [record, setRecord] = useState<Saved | null>();
  const [checks] = useState(() => new Set<string>());
  const [protection, enable] = useState<SaveProtection>();
  const [removing, remove] = useState(false), [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    if (!import.meta.env.VITE_DESKTOP) void savedCopy(location.origin + location.pathname)
      .then(value => { if (active) setRecord(value ?? null); }, () => { if (active) setRecord(null); });
    return () => { active = false; };
  }, []);
  if (import.meta.env.VITE_DESKTOP) return children();
  if (record === undefined) return null;
  if (!record || protection) return children(protection, !record && <OfflineSetup artifact={artifact} checks={checks} enabled={enable} />, checks);
  return <FocusCard title={t("Unlock offline work")} description={t("Enter your passphrase to resume drafts and sync pending saves for this account.")}>
    <div className="grid gap-3">
      {removing ? <>
        <p>{t("Removing this copy permanently discards its drafts and unsynced changes.")}</p>
        <Button onClick={() => remove(false)}>{t("Cancel")}</Button>
        <Button onClick={async () => {
          try {
            const removed = await savedCopy(shortcut().address, null);
            if (removed) await removeProtectedSaves(indexedDB, removed.salt.join("."));
            setRecord(null);
          } catch { fail(true); }
        }}>{t("Delete offline copy")}</Button>
        {failed && <p role="alert">{t("Could not remove all offline data. Check your browser storage.")}</p>}
      </> : <>
        <Passphrase run={async phrase => {
          const { address, target } = shortcut(), marker = sessionMarker();
          const { copy, protection } = await unlockCopy(record, phrase, address, record.session);
          const current = await savedCopy(address);
          if (current?.salt.join(".") !== protection.id || copy.account !== artifact.discussion?.userId || target.id !== artifact.discussion.siteId ||
              marker !== sessionMarker() || document.hidden) throw new Error("Account changed");
          enable(protection);
        }} />
        <Button onClick={() => setRecord(null)}>{t("Continue without offline work")}</Button>
        <Button variant="ghost" onClick={() => remove(true)}>{t("Remove offline copy")}</Button>
      </>}
    </div>
  </FocusCard>;
}
