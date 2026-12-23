import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { cn } from "../cn";
import { Button } from "../design";
import { commentRequest } from "./comment-client";
import { menuButton, quietText } from "./classes";
import { useT } from "./locale";

// A save can outlive the button. Reopened discussions fetch with their own credentials once it settles.
const saving = new Map<string, Promise<void>>();

/** Turns notifications about replies in one discussion on and off. */
export default function FollowDiscussion({ endpoint, shareToken }: { endpoint: string; shareToken?: string }) {
  const t = useT();
  /** Undefined until the server has told. */
  const [following, setFollowing] = useState<boolean>();
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const ask = useCallback((init: RequestInit) => commentRequest<{ following: boolean }>(`${endpoint}/subscription`, shareToken, init)
    .then(answer => setFollowing(answer.following), () => setFailed(!init.signal?.aborted)), [endpoint, shareToken]);
  useEffect(() => {
    const shown = new AbortController();
    const load = () => { if (!shown.signal.aborted) void ask({ signal: shown.signal }); };
    const pending = saving.get(endpoint);
    if (pending) void pending.then(load);
    else load();
    return () => shown.abort();
  }, [ask, endpoint]);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    if (following === undefined) await ask({});
    else {
      const save = ask({ method: "POST", body: JSON.stringify({ following: !following }) });
      saving.set(endpoint, save);
      await save;
      if (saving.get(endpoint) === save) saving.delete(endpoint);
    }
    setBusy(false);
  };
  const Icon = following ? Bell : BellOff;
  return <span className="discussion-follow grid">
    <Button variant="ghost" size="sm" className={menuButton} disabled={following === undefined && !failed && !busy} aria-disabled={busy || undefined} pressed={following ?? false} onClick={() => void press()}
      title={t(following ? "New replies notify you. Unfollow to stop reply notifications; mentions still notify you." : "Notify me about new replies")}>
      <Icon size={14} />{t(following ? "Following" : "Follow discussion")}
    </Button>
    {failed && <small role="alert" className={cn(quietText, "text-destructive")}>{t("Could not update subscription.")}</small>}
  </span>;
}
