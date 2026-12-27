import { storedDrafts } from "@reslope/ui/comments/core/stored-drafts";
import type { Library } from "@/data";
import { keptTexts } from "@/kept-texts";

// Comments that were not sent yet: one entry for each person and artifact. What an entry says is for `storedDrafts`, as in a browser.
const drafts = keptTexts("drafts", 32, 7 * 24 * 60 * 60 * 1000);

/** What this person has begun to write under an artifact. `userId` and `siteId` are what the server calls them. */
export const draftsOf = ({ id }: Pick<Library, "id">, userId: string, siteId: string) =>
  storedDrafts(() => ({ getItem: key => drafts.get(id, key), setItem: (key, text) => drafts.set(id, key, text === "{}" ? undefined : text) }), userId, siteId, Date.now);

export const { drop: dropDrafts, allow: allowDrafts } = drafts;
