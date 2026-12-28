import type { CommentAnchor, CommentAttachment, CommentScope } from "@reslope/contracts/discussions/contracts";
import { commentAnchorSchema } from "@reslope/contracts/discussions/contracts";
import type { CommentMention } from "@reslope/contracts/discussions/mention-types";
import { sameCommentScope } from "@reslope/contracts/discussions/permissions";
import { isMain } from "./view";

/** Text that was not sent yet, as the reader's browser stores it. */
export interface Draft {
  kind: "create" | "reply" | "edit";
  scope: CommentScope;
  /** Where a new comment points. */
  anchor?: CommentAnchor;
  /** The discussion of a reply or an edit. */
  threadId?: string;
  messageId?: string;
  /** The revision the reader started to edit. */
  revision?: number;
  body: string;
  bodyFormat?: "plain" | "lightweight";
  mentions?: CommentMention[];
  attachments?: CommentAttachment[];
  /** Repeating a request under the same id never posts twice. */
  requestId: string | null;
  /** What that request said, when the text has changed since. */
  sent?: Pick<Draft, "body" | "bodyFormat" | "mentions" | "attachments">;
  updatedAt: number;
}
/** Storage for one reader and one artifact. Writing throws when the browser refuses. */
export interface DraftStore {
  read(): Draft[];
  write(drafts: Draft[]): void;
}

export const hasContent = (draft: Pick<Draft, "body" | "attachments">) => Boolean(draft.body.trim() || draft.attachments?.length);

/** 64-bit FNV-1a over code points. */
function fingerprint(text: string) {
  let hash = 0xcbf29ce484222325n;
  for (const char of text) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n);
  return hash.toString(16);
}
/**
 * One draft exists per target. The key names it in storage and in the link that resumes it, so it carries a
 * fingerprint of the position and never the quoted text.
 */
export function draftKey({ kind, scope, anchor, threadId = "", messageId = "" }: Pick<Draft, "kind" | "scope" | "anchor" | "threadId" | "messageId">) {
  return JSON.stringify([scope.versionId, scope.entry, kind, threadId, messageId,
    ...(anchor ? [fingerprint(JSON.stringify(commentAnchorSchema.parse(anchor)))] : [])]);
}

/** A short name for a draft that says nothing about it. */
export const draftId = (draft: Draft) => fingerprint(draftKey(draft));

/** Whether a text was begun on a version that this reader can no longer open. It goes on here instead: also a reply, because a link that moved on has other discussions. */
export const goesOnHere = ({ kind, scope }: Draft, here: CommentScope, versions: boolean) =>
  (kind === "create" || (kind === "reply" && !isMain(here))) && scope.versionId !== here.versionId && sameCommentScope({ ...scope, versionId: here.versionId }, here) && !(isMain(here) && versions);

/** Whether a draft may be shown on this page. The main page also offers drafts for older versions and for shares it manages. */
export function mayResume(draft: Draft, here: CommentScope, everyDiscussion: boolean) {
  if (!hasContent(draft)) return false;
  if (sameCommentScope({ ...draft.scope, versionId: here.versionId }, here)) return isMain(here) || draft.kind !== "edit" || draft.scope.versionId === here.versionId;
  return isMain(here) && draft.scope.siteId === here.siteId && everyDiscussion;
}

/** The drafts of one reader in memory, written to the store on request, but not those that were posted meanwhile. */
export function createDraftShelf(store: DraftStore | null, now: () => number, isPosted: (draft: Draft) => boolean) {
  let drafts: Map<string, Draft> | null = null;
  let refused = false;
  const all = () => drafts ??= new Map((store?.read() ?? []).map(draft => [draftKey(draft), draft]));
  return {
    list: () => [...all().values()],
    find: (key: string) => all().get(key),
    /** Puts a draft on top: it is the first to come back after a reload, even when the clock was set back. */
    keep(draft: Omit<Draft, "updatedAt">) {
      if (!store) return;
      const updatedAt = now();
      for (const [key, other] of all()) all().set(key, { ...other, updatedAt: Math.min(other.updatedAt, updatedAt - 1) });
      all().set(draftKey(draft), { ...draft, updatedAt });
    },
    drop(key: string) { all().delete(key); },
    /** Answers whether every draft with content is safe in the store. */
    save(): boolean {
      if (!store || !drafts) return true;
      for (const [key, draft] of drafts) if (isPosted(draft)) drafts.delete(key);
      try { store.write([...drafts.values()]); refused = false; }
      catch { refused = [...drafts.values()].some(hasContent); }
      return !refused;
    },
    /** Reads the store again next time, because another page of this tab may use it meanwhile. */
    release() { if (!refused) drafts = null; },
  };
}
