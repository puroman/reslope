import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { quietText } from "./classes";
import { draftKey, type Draft } from "./core/drafts";
import { isMain } from "./core/view";
import { useT } from "./locale";

/** Links to the texts that were not sent. A draft for this version opens in place, any other one through its link. */
export function SavedDrafts({ drafts, page, scope, onOpen, onLeave }: {
  drafts: Draft[]; page: string; scope: CommentScope;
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
  return <details className={cn("comment-draft-recovery mx-4 mt-2", quietText)}>
    <summary className="cursor-pointer rounded-sm pointer-coarse:py-3.5">{t("Saved drafts")}</summary>
    {drafts.map(draft => <a key={draftKey(draft)} className="my-2 block text-foreground wrap-anywhere pointer-coarse:my-0 pointer-coarse:py-3.5" href={address(draft)} onClick={event => {
      const here = draft.kind === "create" && draft.scope.versionId === scope.versionId;
      if (here || !onLeave()) event.preventDefault();
      if (here) onOpen(draft);
    }}>{t("Resume saved draft")}: {draft.body.slice(0, 80) || t("Image attachment")}</a>)}
  </details>;
}
