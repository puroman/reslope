import { useEffect, useState } from "react";
import type { NotificationBadge } from "@reslope/contracts/notifications";
import { useUi } from "../runtime";

/** Sent on the window whenever something was read or answered, also by the discussion view. */
export const MARKED = "reslope:notifications-read";
const CHECK_EVERY_MS = 60_000;
const nothing: NotificationBadge = { hasUnread: false };

/** Asks once a minute what is new. A failed check says nothing and waits for the next one. */
export function useInboxBadge(signedIn: boolean) {
  const { json } = useUi();
  const [badge, setBadge] = useState(nothing);
  useEffect(() => {
    if (!signedIn) return;
    let latest = 0, asking = false;
    const ask = async () => {
      if (document.hidden) return;
      const turn = ++latest;
      asking = true;
      const answer = await json<NotificationBadge>("/api/v1/notifications?badge=1").catch(() => null);
      if (turn !== latest) return; // asked again since, so this answer may be out of date
      asking = false;
      if (answer) setBadge(answer);
    };
    void ask();
    const timer = window.setInterval(() => { if (!asking) void ask(); }, CHECK_EVERY_MS);
    window.addEventListener(MARKED, ask);
    return () => {
      latest = -1;
      window.clearInterval(timer);
      window.removeEventListener(MARKED, ask);
    };
  }, [signedIn, json]);
  const { hasUnread: unread, waiting = 0 } = signedIn ? badge : nothing;
  return { signedIn, unread, waiting };
}
export type InboxBadge = ReturnType<typeof useInboxBadge>;
