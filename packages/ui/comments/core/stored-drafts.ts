import { COMMENT_LIMITS, commentAnchorSchema, commentAttachmentSchema, commentScopeSchema } from "@reslope/contracts/discussions/contracts";
import { mentionsSchema } from "@reslope/contracts/discussions/mention-types";
import { z } from "zod";
import { draftKey, hasContent, type Draft, type DraftStore } from "./drafts";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const MOST = 32;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const text = {
  body: z.string().max(COMMENT_LIMITS.body),
  bodyFormat: z.enum(["plain", "lightweight"]).optional(),
  mentions: mentionsSchema.optional(),
  attachments: z.array(commentAttachmentSchema).max(4).optional(),
};
const common = {
  ...text,
  scope: commentScopeSchema,
  requestId: z.uuid().nullable(),
  sent: z.strictObject(text).optional(),
  updatedAt: z.number().finite().nonnegative(),
};
const stored = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("create"), anchor: commentAnchorSchema }),
  z.strictObject({ ...common, kind: z.literal("reply"), threadId: id }),
  z.strictObject({ ...common, kind: z.literal("edit"), threadId: id, messageId: id, revision: z.number().int().positive() }),
]);

/** Where the app around the comments keeps text. Asking for it can throw, as a browser does that blocks its storage. */
export type DraftStorage = () => { getItem(key: string): string | null; setItem(key: string, value: string): void };

/**
 * Drafts live under one key per reader and artifact, as an object of drafts by their key: in a browser in the tab's
 * session storage, in the desktop app in the local storage. They stay there across updates, so this format has to stay readable.
 */
export function storedDrafts(storage: DraftStorage, userId: string, siteId: string, now: () => number): DraftStore {
  const place = "artifact:comment-drafts:v1:" + JSON.stringify([userId, siteId]);
  return {
    read() {
      try {
        const entries: [string, unknown][] = Object.entries(JSON.parse(storage().getItem(place) ?? "{}"));
        return entries.flatMap(([key, value]) => {
          const { success, data } = stored.safeParse(value);
          if (!success) return [];
          const age = now() - data.updatedAt;
          // Drafts of an earlier release have no position in their key.
          const known = key === draftKey(data) || key === draftKey({ ...data, anchor: undefined });
          return known && age >= 0 && age < WEEK ? [data] : [];
        });
      } catch { return []; }
    },
    write(drafts) {
      const newest = drafts.filter(hasContent).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MOST);
      storage().setItem(place, JSON.stringify(Object.fromEntries(newest.map((draft): [string, Draft] => {
        const { siteId, versionId, entry } = draft.scope;
        return [draftKey(draft), { ...draft, scope: { siteId, versionId, entry } }];
      }))));
    },
  };
}
