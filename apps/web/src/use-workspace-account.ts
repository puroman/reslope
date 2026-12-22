import { useEffect, useState } from "react";
import { createArtifactClient } from "@reslope/client";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { useUi } from "@reslope/ui/runtime";

export function useWorkspaceAccount(signInEnabled: boolean) {
  const { path } = useUi();
  const [account, setAccount] = useState<BrowserAccount & { loading?: boolean; error?: boolean }>({
    user: null, isAdmin: false, oidcEnabled: signInEnabled, loading: true,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const client = createArtifactClient({ baseUrl: window.location.origin + path("/") });
    let pending: AbortController | undefined;
    let knownId: string | null | undefined;
    async function check() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const current = await client.browserAccount({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        if (controller.signal.aborted) return;
        const id = current.user?.id ?? null;
        if (knownId !== undefined && knownId !== id) { window.location.reload(); return; }
        knownId = id;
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
  }, [path, signInEnabled, attempt]);
  return { account, refreshAuth: () => setAttempt(value => value + 1) };
}
