import { useMemo, useSyncExternalStore } from "react";
import type { PackageJobStatus as Job } from "@reslope/contracts/package-job";
import { useUi } from "../runtime";
import { AUTH_CHANGE_KEY } from "./session-change";

type Snapshot = {
  /** `unread` says that the newest list did not arrive. The one before stays. */
  now: number; jobs: Job[]; error: string; unread: boolean; pending: string[];
};
const empty: Snapshot = { now: 0, jobs: [], error: "", unread: false, pending: [] };

function tasks(userId: string | null | undefined, base: string, request: typeof fetch) {
  const scope = userId === undefined ? null : base + ":" + (userId ?? "browser");
  let view = empty;
  let notify: (() => void) | undefined;
  const update = (changes: Partial<Snapshot>) => { view = { ...view, ...changes }; notify?.(); };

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
        update({ error: "The signed-in account changed. Reload to see your uploads." });
        return;
      }
      if (!response.ok) throw new Error();
      const { jobs } = await response.json() as { jobs: Job[] };
      if (signal.aborted) return;
      if (!Array.isArray(jobs)) throw new Error();
      update({ jobs, now: Date.now(), error: "", unread: false });
    } catch {
      if (!signal.aborted) update({ now: Date.now(), error: "Could not check your uploads.", unread: true });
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
      if (!signal.aborted) update({ error: "Could not start the upload again. Try again." });
    } finally {
      if (!signal.aborted) update({ pending: view.pending.filter(id => id !== versionId) });
    }
  }

  function subscribe(listener: () => void) {
    if (!scope) return () => {};
    notify = listener;
    function storage(event: StorageEvent) { if (event.key === AUTH_CHANGE_KEY) reset(); }
    void refresh();
    const timer = setInterval(refresh, 3000);
    window.addEventListener("storage", storage);
    window.addEventListener("package-job-submitted", refresh);
    return () => {
      notify = undefined;
      clearInterval(timer);
      window.removeEventListener("storage", storage);
      window.removeEventListener("package-job-submitted", refresh);
      reset();
    };
  }
  return { scope, subscribe, snapshot: () => view, refresh, retry };
}

export function usePackageJobs(userId: string | null | undefined) {
  const { request, path } = useUi();
  const base = path("/");
  const { subscribe, snapshot, ...actions } = useMemo(() => tasks(userId, base, request), [userId, base, request]);
  return { ...useSyncExternalStore(subscribe, snapshot, () => empty), ...actions };
}
export type PackageJobsModel = ReturnType<typeof usePackageJobs>;
