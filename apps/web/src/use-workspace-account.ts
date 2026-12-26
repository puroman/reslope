import { useEffect, useState } from "react";
import { createArtifactClient } from "@reslope/client";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { useUi } from "@reslope/ui/runtime";
import { sha256Hex } from "./sha256";

/** The desktop app first makes sure that the person has a session, which takes a slow server several answers. */
const timeLimit = import.meta.env.VITE_DESKTOP ? 30_000 : 10_000;

/** `madeFor` is the digest of the account that the page itself was made for, or null for nobody. Without it the first answer counts. */
export function useWorkspaceAccount(signInEnabled: boolean, madeFor?: string | null) {
  const { path } = useUi();
  const [account, setAccount] = useState<BrowserAccount & { loading?: boolean; error?: boolean }>({
    user: null, isAdmin: false, oidcEnabled: signInEnabled, loading: true,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const client = createArtifactClient({ baseUrl: window.location.origin + path("/") });
    let pending: AbortController | undefined;
    let known = madeFor;
    async function check() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const current = await client.browserAccount({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeLimit)]) });
        if (controller.signal.aborted) return;
        const digest = current.user && sha256Hex(current.user.id);
        if (known !== undefined && known !== digest) { window.location.reload(); return; }
        known = digest;
        setAccount(current);
      } catch {
        if (!controller.signal.aborted) setAccount({ user: null, isAdmin: false, oidcEnabled: signInEnabled, error: true });
      }
    }
    function storage(event: StorageEvent) { if (event.key === AUTH_CHANGE_KEY) void check(); }
    void check();
    window.addEventListener("storage", storage);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      pending?.abort();
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [path, signInEnabled, madeFor, attempt]);
  return { account, refreshAuth: () => setAttempt(value => value + 1) };
}
