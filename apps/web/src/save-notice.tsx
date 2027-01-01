import { useEffect, useState, type RefObject } from "react";
import { X } from "lucide-react";
import type { bindArtifactHost, SaveState } from "@reslope/artifact-host";
import { Banner, Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";

export function SaveNotice({ state, phone, bridge }: {
  state: SaveState; phone: boolean; bridge: RefObject<ReturnType<typeof bindArtifactHost> | null>;
}) {
  const { t } = useUi();
  const [dismissed, dismiss] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (state !== "synced") return;
    const timer = setTimeout(() => dismiss(true), 3000);
    return () => clearTimeout(timer);
  }, [state]);
  if (dismissed) return null;
  const conflict = state === "conflict";
  async function act() {
    setBusy(true);
    setFailed(false);
    try {
      if (conflict) setFailed(!await bridge.current?.downloadConflicts());
      else await bridge.current?.retrySaves();
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  const title = state === "synced" ? t("Synced") : conflict ? t("Save conflict") :
    state === "blocked" ? t("Couldn’t confirm write access") : phone ? t("Saved on this phone") : t("Saved on this device");
  return <div className="fixed inset-x-3 top-[calc(var(--reader-top,--spacing(0))+max(--spacing(4),env(safe-area-inset-top)))] z-(--layer-toast) mx-auto w-fit max-w-md rounded-box bg-(--glass-strong) shadow-(--shadow-md) [backdrop-filter:var(--blur)]">
    <Banner title={title} announce="polite" tone={state === "synced" ? "success" : state === "pending" ? "neutral" : "warning"}
      actions={<>
        {state !== "synced" && <Button size="sm" busy={busy} disabled={busy} onClick={() => void act()}>{conflict ? t("Download local edits") : t("Retry")}</Button>}
        <Button size="sm" variant="ghost" iconOnly aria-label={t("Dismiss")} onClick={() => dismiss(true)}><X /></Button>
      </>}>
      {failed ? t("Couldn’t open local saves. Try again.") : conflict ? t("Your edit is still on this device. Compare it with the latest version before saving again.")
        : state !== "synced" && t("Waiting for confirmation. Others may still see the previous version.")}
    </Banner>
  </div>;
}
