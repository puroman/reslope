import { PenLine } from "lucide-react";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { bodyText } from "./classes";
import { draftKey, type Draft } from "./core/drafts";
import { isMain } from "./core/view";
import { useT } from "./locale";
import { draftText } from "./presentation";

/** The texts that were not sent, above the comments. A draft that can go on here opens in place, any other one through its link. */
export function SavedDrafts({ drafts, page, scope, here, onOpen, onLeave }: {
  drafts: Draft[]; page: string; scope: CommentScope;
  here: (draft: Draft) => boolean;
  onOpen: (draft: Draft) => void;
  /** Answers whether the page may be left. */
  onLeave: () => boolean;
}) {
  const t = useT();
  const address = (draft: Draft) => {
    const hash = draft.threadId ? `#comment=${encodeURIComponent(draft.threadId)}` : "";
    if (!isMain(scope)) return window.location.pathname + window.location.search + hash;
    const version = draft.kind === "create" ? draft.scope.versionId : scope.versionId;
    return `${page}?${new URLSearchParams({ version, comments: "all", draft: draftKey(draft) })}${hash}`;
  };
  return <div className="comment-draft-recovery mx-2 mt-2 grid max-h-30 grid-cols-[minmax(0,1fr)] flex-none gap-0.5 overflow-auto overscroll-contain" role="group" aria-label={t("Drafts")}>
    {drafts.map(draft => <a key={draftKey(draft)} className={cn("flex min-h-9 items-center gap-2.5 rounded-[10px] px-2 text-foreground no-underline hover:bg-accent pointer-coarse:min-h-11", bodyText)} href={address(draft)} onClick={event => {
      const inPlace = here(draft);
      if (inPlace || !onLeave()) event.preventDefault();
      if (inPlace) onOpen(draft);
    }}><PenLine size={16} className="mx-1.5 flex-none text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate"><b className="font-medium">{t("Draft")}</b><span className="text-(--color-text-secondary)"> · {draftText(draft, t)}</span></span></a>)}
  </div>;
}
