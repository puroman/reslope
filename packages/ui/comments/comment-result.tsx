import { useEffect, useEffectEvent, useState } from "react";
import { GitCommitHorizontal } from "lucide-react";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Button, Dialog, Select } from "../design";
import { commentRequest } from "./comment-client";
import { menuButton, quietText } from "./classes";
import { useT } from "./locale";

type Version = { id: string; number: number };

/** The versions that can be linked, asked for again when the reader returns, perhaps after publishing one. */
function useVersions(url: string, token: string | undefined, wanted: boolean, onError: (cause: unknown) => void) {
  const [versions, setVersions] = useState<Version[]>([]);
  const failed = useEffectEvent(onError);
  useEffect(() => {
    if (!wanted) return;
    let request = new AbortController();
    const ask = () => {
      request.abort();
      const { signal } = request = new AbortController();
      commentRequest<{ versions: Version[] }>(url, token, { signal })
        .then(answer => setVersions(answer.versions), cause => { if (!signal.aborted) failed(cause); });
    };
    ask();
    window.addEventListener("focus", ask);
    return () => { window.removeEventListener("focus", ask); request.abort(); };
  }, [url, token, wanted]);
  return versions;
}

/** Tells which version answers a discussion, and lets those who may link one. */
export function CommentResult({ detail: { thread, permissions }, endpoint, token, busy, versions, onError }: {
  detail: CommentThreadDetail; endpoint: string; token?: string; busy: boolean;
  /** The versions when the screen already has them. */
  versions?: Version[];
  onError: (cause: unknown) => void;
}) {
  const t = useT();
  const url = `${endpoint}/${thread.id}/result`;
  const [open, setOpen] = useState(false), [saving, setSaving] = useState(false);
  const asked = useVersions(url, token, open && !versions && Boolean(permissions.canAssociateResult), onError);
  const choices = versions ?? asked, linked = thread.resultVersionId;
  const name = thread.resultVersionNumber ? `v${thread.resultVersionNumber}` : t("Linked version");
  const link = async (versionId: string | null) => {
    setSaving(true);
    try { await commentRequest(url, token, { method: "PATCH", body: JSON.stringify({ versionId, expectedRevision: thread.revision }) }); }
    catch (cause) { onError(cause); }
    setSaving(false);
    // The discussion behind the dialog shows the answer, or what went wrong.
    setOpen(false);
  };
  return <>
    {linked && <p className={cn("comment-result-linked m-0 px-2 py-1", quietText)}>{t("Answered in")} {name}{thread.resultAssociation?.actorKind === "agent" && ` · ${t("Agent")}`}</p>}
    {permissions.canAssociateResult && <Dialog className="comment-result" open={open} onOpenChange={setOpen} title={t("Link the version that answers this")}
      description={t("The original discussion stays on its version and stays open until someone resolves it.")}
      trigger={<Button data-opens-dialog variant="ghost" size="sm" className={cn("comment-result-open", menuButton)}><GitCommitHorizontal size={16} />{t("Link the version that answers this")}</Button>}>
      <label className="flex items-center gap-2 text-(--color-text-secondary)">{t("Version")}<Select className="min-w-0 flex-1" disabled={busy || saving} value={linked ?? ""} onChange={event => void link(event.target.value || null)}>
        <option value="">{t("No linked version")}</option>
        {linked && !choices.some(({ id }) => id === linked) && <option value={linked}>{name}</option>}
        {choices.map(({ id, number }) => <option key={id} value={id}>v{number}</option>)}
      </Select></label>
    </Dialog>}
  </>;
}
