import { X } from "lucide-react";
import { useState } from "react";
import { cn } from "@reslope/ui/cn";
import { Button, overlaySurface } from "@reslope/ui/design";
import { readLocal, writeLocal } from "@reslope/ui/local-store";
import { useUi } from "@reslope/ui/runtime";

/** A hint only. Membership, pins and shortcut access always come from the server. */
export function KeepApp({ identity, pinned, pending, pin, shortcut, create }: {
  identity: string; pinned: boolean; pending: boolean; pin: () => void; shortcut: string; create: () => void;
}) {
  const { t } = useUi();
  const key = "reslope:keep-app:" + identity;
  const [dismissed, setDismissed] = useState(() => readLocal(key) === "1");
  function dismiss() {
    setDismissed(true);
    writeLocal(key, "1");
  }
  if (dismissed) return null;
  return <aside aria-label={t("Keep this app handy")} className={cn(overlaySurface, "fixed inset-x-3 bottom-[calc(var(--reader-bottom,--spacing(0))+max(--spacing(4),env(safe-area-inset-bottom)))] z-(--layer-toast) mx-auto grid max-w-sm gap-2 p-3 [:root:has(.version-toast)_&]:hidden")}>
    <div className="flex items-center justify-between gap-2">
      <strong role="status" className="text-sm font-medium">{t("Keep this app handy")}</strong>
      <Button variant="ghost" iconOnly aria-label={t("Dismiss")} onClick={dismiss}><X /></Button>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button disabled={pinned || pending} busy={pending} onClick={pin}>{t(pinned && !pending ? "Pinned" : "Pin")}</Button>
      <Button variant="primary" disabled={pending} onClick={() => { dismiss(); create(); }}>{shortcut}</Button>
    </div>
  </aside>;
}
