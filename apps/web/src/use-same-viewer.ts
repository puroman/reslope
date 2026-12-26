import { useCallback, useEffect, useRef } from "react";
import { useUi } from "@reslope/ui/runtime";
import { allowReload, nameAccount, reloadForAccount, watchAccount } from "./account-watch";

/**
 * Loads the page again when someone else has signed in, or the viewer has signed out. It looks when the window gets the focus,
 * when another tab says so, and when a request sent with the returned function is refused with 401.
 */
export function useSameViewer(viewer: { userId?: string | null } | null | undefined) {
  const { request } = useUi();
  const watching = Boolean(viewer), userId = viewer?.userId ?? null;
  const look = useRef<() => void>(undefined);
  useEffect(() => {
    if (!watching) return;
    let active = true;
    nameAccount(userId);
    const check = async () => {
      const answer = await request("/api/v1/auth/me", { cache: "no-store" }).catch(() => null);
      const body = answer?.ok ? await answer.json().catch(() => null) : null; // A temporary failure changes nothing.
      if (!active || !body) return;
      if ((body.user?.id ?? null) === userId) allowReload();
      else reloadForAccount();
    };
    look.current = check;
    const stop = watchAccount(() => void check());
    return () => { active = false; look.current = undefined; stop(); };
  }, [watching, userId, request]);
  return useCallback<typeof fetch>(async (...args) => {
    const answer = await request(...args);
    if (answer.status === 401) look.current?.();
    return answer;
  }, [request]);
}
