import "./account.css";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useEffect, useState } from "react";
import { useUi } from "../runtime";

export default function WelcomeNotice({ arrival }: { arrival: string | null }) {
  const { request, t } = useUi();
  const [visible, show] = useState(false);
  useEffect(() => {
    if (arrival === null) return;
    const check = new AbortController();
    let timer: number | undefined;
    async function verify() {
      const response = await request("/api/auth/me", { cache: "no-store", signal: check.signal });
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
  const message = Number.isFinite(count) && count > 0 ? count + " " + t("sites are now yours") : t("Signed in");
  return <div role="status" aria-live="polite" className="toast show" data-notice="welcome" onClick={() => show(false)}>
    <span>{message}</span>
  </div>;
}
