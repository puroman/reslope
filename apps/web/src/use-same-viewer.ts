import { useEffect } from "react";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { useUi } from "@reslope/ui/runtime";

/** Loads the page again when someone else has signed in, or the viewer has signed out, in another tab. */
export function useSameViewer(viewer: { userId?: string | null } | null | undefined) {
  const { request } = useUi();
  const watching = Boolean(viewer), userId = viewer?.userId ?? null;
  useEffect(() => {
    if (!watching) return;
    let active = true;
    const check = async () => {
      const answer = await request("/api/v1/auth/me", { cache: "no-store" }).catch(() => null);
      const body = answer?.ok ? await answer.json().catch(() => null) : null; // A temporary failure changes nothing.
      if (active && body && (body.user?.id ?? null) !== userId) window.location.reload();
    };
    const onStorage = (event: StorageEvent) => { if (event.key === AUTH_CHANGE_KEY) void check(); };
    window.addEventListener("focus", check);
    window.addEventListener("storage", onStorage);
    return () => { active = false; window.removeEventListener("focus", check); window.removeEventListener("storage", onStorage); };
  }, [watching, userId, request]);
}
