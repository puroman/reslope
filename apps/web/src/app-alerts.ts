import { ALERT_KINDS, type AlertRequest, type AlertStatus, type AppAlert } from "@reslope/contracts/artifact-data-runtime";

type Kind = AppAlert["kind"];
type Pending = AppAlert & { version: string };
type State = { settings: AlertStatus; pending: Pending[]; last: Partial<Record<Kind, number>> };
const empty = (): State => ({ settings: { timer: false, group: false, reminder: false, background: false }, pending: [], last: {} });
const interval = { timer: 10_000, group: 60_000, reminder: 60_000 };
const grace = { timer: 5 * 60_000, group: 60 * 60_000, reminder: 60 * 60_000 };
const change = "reslope:app-alerts";
const background = () => typeof Notification !== "undefined" && Notification.permission === "granted";
const stale = (job: Pending) => Date.now() - job.at > grace[job.kind];

/** The reader supplies the immutable site and account. Nothing from the frame selects a store. */
export function alertStore(mount: string, account: string, site: string) {
  const key = change + JSON.stringify([mount, account, site]);

  function read(): State {
    try {
      const state: State = JSON.parse(localStorage.getItem(key) ?? "null");
      if (state?.settings && Array.isArray(state.pending) && state.last) {
        // Another version of the reader may have saved kinds that this one does not have.
        const { settings } = empty();
        for (const key of [...ALERT_KINDS, "background"] as const) settings[key] = state.settings[key] === true;
        return { ...state, settings, pending: state.pending.filter(job => ALERT_KINDS.includes(job.kind)) };
      }
    } catch { /* Storage disabled or cleared. Never infer permission. */ }
    return empty();
  }

  // Serialize read-modify-write across tabs, including the final claim after checking access.
  async function update(apply: (state: State) => boolean) {
    function write() {
      const state = read();
      if (!apply(state)) return false;
      localStorage.setItem(key, JSON.stringify(state));
      window.dispatchEvent(new Event(change));
      return true;
    }
    try { return navigator.locks ? await navigator.locks.request(key, write) : write(); }
    catch { return false; }
  }

  function subscribe(refresh: () => void) {
    const changed = (event: StorageEvent) => { if (!event.key || event.key === key) refresh(); };
    window.addEventListener(change, refresh);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener(change, refresh);
      window.removeEventListener("storage", changed);
    };
  }

  return {
    read, subscribe, update,
    allow(setting: keyof AlertStatus, enabled: boolean) {
      return update(state => {
        state.settings[setting] = enabled;
        if (!enabled) state.pending = state.pending.filter(job => job.kind !== setting);
        return true;
      });
    },
    async call(version: string, input: AlertRequest, signal: AbortSignal) {
      if (input.action === "status") {
        const { settings } = read();
        return { ...settings, background: settings.background && background() };
      }
      return update(state => {
        if (signal.aborted) return false;
        state.pending = state.pending.filter(job => job.id !== input.id && !stale(job));
        if (input.action === "cancel") return true;
        const { kind, id, at } = input;
        const delay = at - Date.now();
        // A group event may already be due by the time the access check completes.
        if (!state.settings[kind] || state.pending.length >= 16 || delay < -5000 || delay > 7 * 86400000) return false;
        state.pending.push({ version, kind, id, at });
        state.pending.sort((a, b) => a.at - b.at);
        return true;
      });
    },
  };
}

export type AlertStore = ReturnType<typeof alertStore>;

/** Keep the clock outside the sandbox. A shortcut may discard the entire preview when hidden. */
export function watchAlerts(
  store: AlertStore,
  allowed: (version: string) => Promise<boolean>,
  deliver: (kind: Kind) => Promise<boolean>,
) {
  let stopped = false, checking = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const canShow = ({ settings }: State) => !document.hidden || settings.background && background();

  function wake() {
    clearTimeout(timer);
    if (stopped || checking) return;
    const state = store.read(), job = state.pending[0];
    if (job && canShow(state)) timer = setTimeout(() => void due(job), Math.max(0, job.at - Date.now()));
  }

  async function due(job: Pending) {
    checking = true;
    let retry = false;
    try {
      const { kind, id, version, at } = job;
      const available = !stale(job) && await allowed(version);
      let show = false, changed = false;
      const claimed = await store.update(state => {
        const index = state.pending.findIndex(item => item.id === id && item.kind === kind && item.version === version && item.at === at);
        if (stopped || index < 0 || !canShow(state) || at > Date.now()) return false;
        changed = true;
        state.pending.splice(index, 1);
        if (available && state.settings[kind] && !stale(job) && Date.now() - (state.last[kind] ?? -Infinity) >= interval[kind]) {
          state.last[kind] = Date.now();
          show = true;
        }
        return true;
      });
      if (claimed && show && !stopped && !(await deliver(kind))) {
        // A platform can grant permission but still refuse system delivery. Keep a foreground fallback.
        await store.update(state => {
          if (!state.settings[kind] || state.pending.some(item => item.id === id) || state.pending.length >= 16) return false;
          state.settings.background = false;
          delete state.last[kind];
          state.pending.unshift(job);
          return true;
        });
      }
      retry = !claimed && changed;
    } catch { retry = true; }
    finally {
      checking = false;
      if (!stopped && retry) timer = setTimeout(wake, 30_000);
      else wake();
    }
  }

  const unsubscribe = store.subscribe(wake);
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  window.addEventListener("pageshow", wake);
  wake();
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
    window.removeEventListener("pageshow", wake);
  };
}
