import { useEffect, useState, type ReactNode } from "react";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { Banner, Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";

export function SessionGuard({ feedIdentityDigest, children }: { feedIdentityDigest: string; children: ReactNode }) {
  const { request, t } = useUi();
  const [state, setState] = useState<"ready" | "checking" | "error">("ready");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    let identityUnconfirmed = false;
    const check = async () => {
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
          setState("checking");
          window.location.reload();
        } else {
          identityUnconfirmed = false;
          setState("ready");
        }
      } catch {
        if (!current.signal.aborted && identityUnconfirmed) setState("error");
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_CHANGE_KEY) return;
      identityUnconfirmed = true;
      void check();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    void check();
    return () => {
      controller?.abort();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [feedIdentityDigest, attempt, request]);
  return <>
    {state === "error" && <Banner tone="warning" announce="assertive" actions={<Button size="sm" onClick={() => setAttempt(n => n + 1)}>{t("Try again")}</Button>}>
      {t("Could not check which account is signed in.")}</Banner>}
    {state === "checking" && <p role="status" className="sr-only">{t("Loading…")}</p>}
    {state === "ready" && children}
  </>;
}
