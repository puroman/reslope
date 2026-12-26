import { useEffect, useState, type ReactNode } from "react";
import { Banner, Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { allowReload, nameAccount, reloadForAccount, watchAccount } from "./account-watch";

export function SessionGuard({ feedIdentityDigest, children }: { feedIdentityDigest: string; children: ReactNode }) {
  const { request, t } = useUi();
  const [state, setState] = useState<"ready" | "checking" | "error">("ready");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    let identityUnconfirmed = false;
    const check = async (certain = false) => {
      identityUnconfirmed ||= certain;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      if (identityUnconfirmed) setState("checking");
      try {
        const response = await request("/api/v1/auth/me?controls=feed", {
          cache: "no-store", signal: AbortSignal.any([current.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error("Identity unavailable");
        const { user, identityDigest } = await response.json();
        if (current.signal.aborted) return;
        if (user !== null && (typeof user?.id !== "string" || typeof identityDigest !== "string")) {
          throw new Error("Missing identity");
        }
        if (user === null || identityDigest !== feedIdentityDigest) {
          setState(reloadForAccount() ? "checking" : "error");
        } else {
          allowReload();
          nameAccount(user.id);
          identityUnconfirmed = false;
          setState("ready");
        }
      } catch {
        if (!current.signal.aborted && identityUnconfirmed) setState("error");
      }
    };
    const stop = watchAccount(certain => void check(certain));
    void check();
    return () => {
      controller?.abort();
      stop();
    };
  }, [feedIdentityDigest, attempt, request]);
  return <>
    {state === "error" && <Banner tone="warning" announce="assertive" actions={<Button size="sm" onClick={() => { allowReload(); setAttempt(n => n + 1); }}>{t("Try again")}</Button>}>
      {t("Could not check who is signed in.")}</Banner>}
    {state === "checking" && <p role="status" className="sr-only">{t("Loading…")}</p>}
    {state === "ready" && children}
  </>;
}
