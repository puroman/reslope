import type { BrowserAccount } from "@reslope/contracts/browser";
import { countText } from "@reslope/contracts/i18n";
import { useEffect, useState } from "react";
import { cn } from "../cn";
import { overlaySurface } from "../design/overlay";
import { useUi } from "../runtime";

/* The same surface and place as a message from ToastRegion. */
const toast = cn("toast show", overlaySurface,
  "fixed inset-x-0 bottom-[max(--spacing(6),env(safe-area-inset-bottom,--spacing(0)))] z-(--layer-toast) mx-auto flex min-h-10 w-max max-w-[calc(100%_-_--spacing(8))] items-center px-3 py-1 text-base/6 font-medium sm:text-sm/5",
  "transition-[opacity,translate] duration-(--duration-slow) ease-(--ease-out) starting:translate-y-2 starting:opacity-0");

export default function WelcomeNotice({ arrival }: { arrival: string | null }) {
  const { request, t } = useUi();
  const [visible, show] = useState(false);
  useEffect(() => {
    if (arrival === null) return;
    const check = new AbortController();
    let timer: number | undefined;
    async function verify() {
      const response = await request("/api/v1/auth/me", { cache: "no-store", signal: check.signal });
      if (!response.ok) return;
      const account: BrowserAccount = await response.json();
      if (!account.user?.id || check.signal.aborted) return;
      show(true);
      timer = window.setTimeout(() => show(false), 4000);
    }
    void verify().catch(() => { /* Skip the notice if the session could not be verified. */ });
    return () => { check.abort(); clearTimeout(timer); };
  }, [arrival, request]);

  if (!visible) return null;
  const count = Number.parseInt(arrival ?? "", 10);
  const message = Number.isFinite(count) && count > 0 ? countText(t, count, "{n} artifact is now yours", "{n} artifacts are now yours") : t("Signed in");
  return <div role="status" aria-live="polite" className={toast} data-notice="welcome" onClick={() => show(false)}>
    <span>{message}</span>
  </div>;
}
