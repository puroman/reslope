import { useEffect, useMemo, useState, type RefObject } from "react";
import type { ArtifactMetadata } from "@reslope/contracts/browser";
import type { AlertStatus } from "@reslope/contracts/artifact-data-runtime";
import { Banner, Button, Checkbox, Dialog, useToast } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { alertStore, watchAlerts, type AlertStore } from "./app-alerts";
import { alertAccess, enableBackground, showBackground } from "./app-alert-browser";

export function useAppAlerts(artifact: ArtifactMetadata, direct: boolean) {
  const { path } = useUi();
  const { siteId, userId } = artifact.discussion ?? {};
  const enabled = direct && !import.meta.env.VITE_DESKTOP && artifact.uses?.includes("alerts");
  return useMemo(() => enabled && userId && siteId ? alertStore(path("/"), userId, siteId) : undefined,
    [enabled, path, userId, siteId]);
}

/** The shell stays mounted when a locked shortcut removes its preview. */
export function AppAlertDelivery({ artifact }: { artifact: ArtifactMetadata }) {
  const store = useAppAlerts(artifact, true);
  const { path, t } = useUi(), { add } = useToast();
  const { slug, discussion } = artifact, account = discussion?.userId;
  useEffect(() => {
    if (!store || !account) return;
    return watchAlerts(store, version => alertAccess(path, slug, account, version), async kind => {
      const message = kind === "rest" ? t("Rest timer finished") : kind === "group" ? t("New group activity") : t("App reminder");
      if (document.hidden) return showBackground(path, message);
      add({ title: message, priority: "high" });
      return true;
    });
  }, [account, add, path, slug, store, t]);
  return null;
}

export function AppAlertControls({ store, title, close, finalFocus }: {
  store: AlertStore; title: string; close: () => void; finalFocus: RefObject<HTMLElement | null>;
}) {
  const { path, t, locale } = useUi();
  const [state, setState] = useState(store.read);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const read = () => setState(store.read());
    read();
    const unsubscribe = store.subscribe(read);
    window.addEventListener("focus", read);
    return () => { unsubscribe(); window.removeEventListener("focus", read); };
  }, [store]);
  const labels = { rest: t("Rest timers"), group: t("Group activity"), reminder: t("Reminders"), background: t("Show on this device when the app is in the background") };
  const supported = typeof Notification !== "undefined" && window.isSecureContext;
  const denied = supported && Notification.permission === "denied";
  async function change(key: keyof AlertStatus, enabled: boolean) {
    setBusy(true);
    setProblem("");
    try {
      if (key === "background" && enabled && !await enableBackground(path)) {
        setProblem(t("Background alerts are unavailable. You can still see alerts in the app."));
        return;
      }
      if (!await store.allow(key, enabled)) setProblem(t("Could not save this choice. Check browser storage."));
    } finally { setBusy(false); }
  }
  return <Dialog open title={t("App alerts")} finalFocus={finalFocus} onOpenChange={open => { if (!open) close(); }}
    footer={<Button onClick={close}>{t("Done")}</Button>}>
    <div>{t("Choose which alerts you want from {app} for your account in this browser. Turning a type off cancels its pending alerts.", { app: title })}</div>
    {(["rest", "group", "reminder", "background"] as const).map(key =>
      <label key={key} className="flex min-h-11 items-center gap-2">
        <Checkbox checked={state.settings[key]} disabled={busy || key === "background" && !state.settings.background && (!supported || denied)}
          onChange={event => void change(key, event.target.checked)} />
        {labels[key]}
      </label>)}
    <div className="text-sm text-muted-foreground">{!supported || denied
      ? t("System notifications are unavailable. Keep the app visible for alerts.")
      : t("Keep this app open and online. Your browser may pause timers when the screen locks. System notifications show only the type of alert.")}</div>
    {problem && <Banner tone="warning" announce="assertive">{problem}</Banner>}
    {state.pending.length > 0 && <div className="grid gap-2">
      <strong>{t("Scheduled alerts")}</strong>
      {state.pending.map(job => <div key={job.id} className="flex items-center justify-between gap-2">
        <span>{labels[job.kind]} · {new Date(job.at).toLocaleString(locale)}</span>
        <Button size="sm" onClick={async () => {
          if (!await store.call(job.version, { action: "cancel", id: job.id }, new AbortController().signal)) setProblem(t("Could not cancel this alert."));
        }}>{t("Cancel")}</Button>
      </div>)}
    </div>}
  </Dialog>;
}
