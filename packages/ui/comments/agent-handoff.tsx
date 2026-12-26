import { useState } from "react";
import { Bot } from "lucide-react";
import { cn } from "../cn";
import { Button, Checkbox, Dialog } from "../design";
import { useCommentToast } from "./comment-toast";
import { agentRequest } from "./core/handoff";
import { quietText } from "./classes";
import type { Pin } from "./core/overview";
import { useT } from "./locale";
import { commentText } from "./presentation";

/** Lets the reader pick comments and copies a request that their agent can answer. */
export function AgentHandoff({ pins, slug, address }: { pins: Pin[]; slug: string; address: string }) {
  const t = useT(), toast = useCommentToast();
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const picked = pins.filter(({ id }) => !left.has(id)).map(({ id }) => id);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(agentRequest({ address, slug, threadIds: picked }));
      toast.showSuccess(t("Copied. Paste it to your agent."));
      setOpen(false);
    } catch { toast.setNotice(t("Could not copy the request. Allow access to the clipboard and try again.")); }
  };
  return <Dialog open={open} title={t("Hand comments to your agent")}
    description={t("Your agent reads these comments with its own access, publishes a new version and links it here. You check the result and resolve.")}
    onOpenChange={next => {
      setOpen(next);
      // An answered comment waits for a person.
      if (next) setLeft(new Set(pins.filter(({ answered }) => answered).map(({ id }) => id)));
    }}
    trigger={<Button variant="secondary" className="agent-handoff w-full"><Bot /><span className="truncate">{t("Hand comments to your agent")}</span></Button>}
    footer={<Button variant="primary" disabled={!picked.length} onClick={() => void copy()}>{t(picked.length === 1 ? "Copy request for 1 comment" : "Copy request for {n} comments", { n: picked.length })}</Button>}>
    <div className="mb-1 flex items-center gap-1">
      <span className={cn("flex-1 tabular-nums", quietText)} role="status">{t("{n} of {total} selected", { n: picked.length, total: pins.length })}</span>
      <Button variant="ghost" size="sm" disabled={picked.length === pins.length} onClick={() => setLeft(new Set())}>{t("Select all")}</Button>
      <Button variant="ghost" size="sm" disabled={!picked.length} onClick={() => setLeft(new Set(pins.map(({ id }) => id)))}>{t("None")}</Button>
    </div>
    <div className="agent-handoff-list grid">
      {pins.map(({ id, root }) => <label key={id} className="flex cursor-pointer items-start gap-2.5 rounded-lg p-2 hover:bg-accent [&>input]:mt-0.5">
        <Checkbox checked={!left.has(id)} onChange={() => setLeft(before => {
          const next = new Set(before);
          if (!next.delete(id)) next.add(id);
          return next;
        })} />
        <span className="line-clamp-2 min-w-0 wrap-anywhere"><b className="font-medium">{root?.authorDisplayName || t("Participant")}</b> {commentText(root, t)}</span>
      </label>)}
    </div>
  </Dialog>;
}
