import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PersonalRecord, PersonalReview } from "@reslope/contracts/artifact-data-http";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import ConfirmDialog from "@reslope/ui/confirm-dialog";
import { Banner, Button, Dialog } from "@reslope/ui/design";
import { downloadBlobFile } from "@reslope/ui/reader/download";
import { useUi } from "@reslope/ui/runtime";

type Question = { path: string; signal: AbortSignal; close: (shared: boolean) => void };

export function useShareReview() {
  const [question, setQuestion] = useState<Question>();
  const active = useRef(false);
  const requestShare = useCallback((path: string, signal: AbortSignal) => new Promise<boolean>(resolve => {
    if (active.current || signal.aborted || document.hidden) return resolve(false);
    active.current = true;
    function cancel() { close(false); }
    function close(shared: boolean) {
      signal.removeEventListener("abort", cancel);
      active.current = false;
      setQuestion(undefined);
      resolve(shared);
    }
    signal.addEventListener("abort", cancel, { once: true });
    setQuestion({ path, signal, close });
  }), []);
  return { requestShare, question };
}

type Change = { action: "delete" | "withdraw" | "share"; record: PersonalRecord } | { action: "delete_all" };

export function PersonalData({ slug, versionId, account, request, question, close, finalFocus }: {
  slug: string; versionId: string; account: string; request: typeof fetch; question?: Question;
  close: () => void; finalFocus: RefObject<HTMLElement | null>;
}) {
  const { t } = useUi();
  const [state, setState] = useState<PersonalReview>();
  const [change, setChange] = useState<Change>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const send = useCallback(async (body: object, signal?: AbortSignal) => {
    const response = await request(`/api/v1/artifacts/${encodeURIComponent(slug)}/data/personal?${new URLSearchParams({ version_id: versionId })}`, {
      method: "POST", cache: "no-store", redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000), body: JSON.stringify(body),
      headers: { [ACCOUNT_HEADER]: account, "content-type": "application/json" },
    });
    if (!response.ok) throw new Error();
    return response;
  }, [account, request, slug, versionId]);
  function checkAgain() {
    setState(undefined);
    setProblem("");
    reload(n => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    void send({ action: "review" }, controller.signal).then(response => response.json()).then(value => {
      if (!controller.signal.aborted) setState(value);
    }).catch(() => {
      if (!controller.signal.aborted) setProblem(t("Could not check your records. Shared results may still be visible."));
    });
    return () => controller.abort();
  }, [refresh, send, t]);
  async function download() {
    setBusy(true);
    try {
      const response = await send({ action: "export" });
      downloadBlobFile(await response.blob(), slug + "-my-data.json");
    } catch { setProblem(t("Could not export your records.")); }
    finally { setBusy(false); }
  }

  const approved = useRef(false);
  async function apply() {
    if (!state || !change) return;
    setBusy(true);
    try {
      const { action } = change;
      const response = await send("record" in change ? { action, path: change.record.path, review: change.record.review }
        : { action, review: state.review }, question?.signal);
      if ((await response.json()).ok !== true) throw new Error();
      approved.current = true;
    } catch {
      setProblem(t("Could not confirm the change. A result may still be visible. Check again before retrying."));
    } finally { setBusy(false); }
  }
  function finish() {
    if (approved.current) {
      approved.current = false;
      if (question) question.close(change?.action === "share");
      else checkAgain();
    }
    setChange(undefined);
  }
  const rows = question ? state?.records.filter(row => row.path === question.path) : state?.records;
  const deleting = change?.action === "delete" || change?.action === "delete_all";
  return <>
    <Dialog open title={t(question ? "Review sharing" : "My data")} size="wide" finalFocus={finalFocus}
      description={t("Private records belong to your account in this app. Sharing publishes a separate summary. Editing or deleting a record removes its summary.")}
      closeDisabled={busy} onOpenChange={open => { if (!open && !busy) question ? question.close(false) : close(); }}
      footer={!question && state && <>
        <Button disabled={busy} onClick={download}>{t("Export my data")}</Button>
        {state.writable && state.records.length > 0 && <Button variant="danger" disabled={busy || !!problem}
          onClick={() => setChange({ action: "delete_all" })}>{t("Delete all my records")}</Button>}
      </>}>
      {problem && <Banner again={checkAgain}>{problem}</Banner>}
      {!problem && !state && <span role="status">{t("Checking your records…")}</span>}
      {rows?.length === 0 && <span>{t(question ? "This private record is unavailable." : "No private records in this app.")}</span>}
      {rows?.map(record => {
        const summary = record.shared ?? record.preview;
        return <section key={record.path} className="grid gap-2 rounded-lg border border-border p-3 wrap-anywhere">
          <strong>{t(record.shared ? "Shared summary" : problem ? "Sharing unconfirmed" : "Private")}</strong>
          <bdi className="text-sm text-muted-foreground">{record.path.split("/").slice(3).join("/")}</bdi>
          {summary && <>
            <span>{t(record.shared ? "People with access can see these fields and IDs." : "If you share, people with access can see these fields and IDs.")}</span>
            <code dir="ltr" className="whitespace-pre-wrap">{summary.path}{"\n"}{JSON.stringify(summary.data, null, 2)}</code>
          </>}
          {question && !summary && <span>{t("There is no summary available to share in this version.")}</span>}
          {state?.writable && <div className="flex flex-wrap gap-2">
            {summary && <Button variant="secondary" disabled={busy || !!problem}
              onClick={() => setChange({ action: record.shared ? "withdraw" : "share", record })}>
              {t(record.shared ? "Withdraw summary" : "Share summary")}</Button>}
            {!question && <Button variant="ghost" disabled={busy || !!problem} onClick={() => setChange({ action: "delete", record })}>{t("Delete record")}</Button>}
          </div>}
        </section>;
      })}
    </Dialog>
    {change && <ConfirmDialog fromArtifact={!!question} cancelPrimary danger={deleting}
      title={t(change.action === "share" ? "Share this summary?" : change.action === "withdraw" ? "Withdraw this summary?"
        : change.action === "delete_all" ? "Delete all your private records?" : "Delete this private record?")}
      body={change.action === "share" ? t("People with access to this app can see the IDs and fields you just reviewed. Future records stay private.")
        : change.action === "withdraw" ? t("The summary will disappear from the app. Your private record stays.")
        : t("This removes the selected records and their summaries from the app. It cannot recall copies already downloaded.")}
      confirmLabel={t(deleting ? "Delete" : change.action === "share" ? "Share" : "Withdraw")}
      onConfirm={apply} onClose={finish} />}
  </>;
}
