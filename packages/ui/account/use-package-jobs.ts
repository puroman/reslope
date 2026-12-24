import { useMemo, useSyncExternalStore } from "react";
import type { PackageJobStatus as Job } from "@reslope/contracts/package-job";
import { readLocal, writeLocal } from "../local-store";
import { useUi } from "../runtime";
import { AUTH_CHANGE_KEY } from "./session-change";
import { acknowledgeJobs, readJobReceipts, type JobReceipts } from "./job-stages";

type Snapshot = {
  now: number; loaded: boolean; jobs: Job[]; error: string; pending: string[]; receipts: JobReceipts;
};
const empty: Snapshot = { now: 0, loaded: false, jobs: [], error: "", pending: [], receipts: {} };

function tasks(userId: string | null | undefined, base: string, request: typeof fetch) {
  const scope = userId === undefined ? null : base + ":" + (userId ?? "browser");
  const key = "reslope:upload-read:" + scope;
  let view = empty;
  let notify: (() => void) | undefined;
  const update = (changes: Partial<Snapshot>) => { view = { ...view, ...changes }; notify?.(); };
  function markRead(visible: Job[]) {
    const previous = { ...view.receipts, ...readJobReceipts(readLocal(key)) };
    const receipts = acknowledgeJobs(visible, previous);
    if (JSON.stringify(receipts) === JSON.stringify(previous)) return;
    update({ receipts });
    if (writeLocal(key, JSON.stringify(receipts))) window.dispatchEvent(new Event("package-jobs-read"));
  }

  let account = new AbortController();
  let read: AbortController | undefined;
  function reset() {
    account.abort();
    account = new AbortController();
    read?.abort();
    read = undefined;
    update(empty);
  }

  async function refresh() {
    if (read) return;
    read = new AbortController();
    const { signal } = read;
    try {
      const response = await request("/api/v1/uploads/jobs", { signal, headers: { "x-reslope-account": userId ?? "anonymous" } });
      if (signal.aborted) return;
      if (response.status === 409) {
        reset();
        update({ loaded: true, error: "The signed-in account changed. Reload to see your upload tasks." });
        return;
      }
      if (!response.ok) throw new Error();
      const { jobs } = await response.json() as { jobs: Job[] };
      if (signal.aborted) return;
      if (!Array.isArray(jobs)) throw new Error();
      for (const job of jobs) {
        if (job.status === "completed" && typeof job.result?.editToken === "string") {
          try { localStorage.setItem("sites:editToken:" + job.result.slug, job.result.editToken); } catch { /* Storage is optional. */ }
        }
      }
      update({ jobs, now: Date.now(), loaded: true, error: "" });
    } catch {
      if (!signal.aborted) update({ now: Date.now(), loaded: true, error: "Could not refresh package processing. Your tasks continue in the background." });
    } finally { if (!signal.aborted) read = undefined; }
  }

  async function retry({ versionId }: Job) {
    if (!scope || view.pending.includes(versionId)) return;
    const { signal } = account;
    update({ pending: [...view.pending, versionId] });
    try {
      const response = await request("/api/v1/uploads/" + encodeURIComponent(versionId) + "/retry", { method: "POST", signal });
      if (!response.ok) throw new Error();
      const replacement = await response.json();
      if (signal.aborted) return;
      // A list requested before the retry could still show the old failure.
      read?.abort();
      read = undefined;
      update({ error: "", jobs: view.jobs.map(job => job.versionId === versionId ? replacement : job) });
      window.dispatchEvent(new Event("package-job-submitted"));
    } catch {
      if (!signal.aborted) update({ error: "Could not retry package processing. Try again." });
    } finally {
      if (!signal.aborted) update({ pending: view.pending.filter(id => id !== versionId) });
    }
  }

  function subscribe(listener: () => void) {
    if (!scope) return () => {};
    notify = listener;
    const sync = () => update({ receipts: readJobReceipts(readLocal(key)) });
    function storage(event: StorageEvent) {
      if (event.key === AUTH_CHANGE_KEY) { reset(); sync(); }
      else if (!event.key || event.key === key) sync();
    }
    sync();
    void refresh();
    const timer = setInterval(refresh, 3000);
    window.addEventListener("storage", storage);
    window.addEventListener("package-jobs-read", sync);
    window.addEventListener("package-job-submitted", refresh);
    return () => {
      notify = undefined;
      clearInterval(timer);
      window.removeEventListener("storage", storage);
      window.removeEventListener("package-jobs-read", sync);
      window.removeEventListener("package-job-submitted", refresh);
      reset();
    };
  }
  return { scope, subscribe, snapshot: () => view, retry, markRead };
}

export function usePackageJobs(userId: string | null | undefined) {
  const { request, path } = useUi();
  const base = path("/");
  const { subscribe, snapshot, ...actions } = useMemo(() => tasks(userId, base, request), [userId, base, request]);
  return { ...useSyncExternalStore(subscribe, snapshot, () => empty), ...actions };
}
export type PackageJobsModel = ReturnType<typeof usePackageJobs>;
