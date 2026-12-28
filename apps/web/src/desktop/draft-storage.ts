import type { DraftStorage } from "@reslope/ui/comments/core/stored-drafts";

const PLACE = "artifact:comment-drafts:", WEEK = 7 * 24 * 60 * 60 * 1000;

/** `storedDrafts` passes over drafts of more than a week. On the disk they have to go, also those of artifacts that nobody opens again. */
function dropOld() {
  for (const key of Object.keys(localStorage).filter(key => key.startsWith(PLACE))) {
    let fresh: [string, { updatedAt: number }][] = [];
    try { fresh = Object.entries<{ updatedAt: number }>(JSON.parse(localStorage.getItem(key)!)).filter(([, { updatedAt }]) => updatedAt > Date.now() - WEEK); } catch { /* Nobody can read it. */ }
    draftStorage().setItem(key, JSON.stringify(Object.fromEntries(fresh)));
  }
}

/**
 * Takes the place of `packages/ui/comments/draft-storage.ts`. The session storage ends with the app, so drafts are in the local storage, which each account has for itself.
 * After a sign-out the app sets `reslopeSignedOut` (`apps/desktop/src/signed-out.ts`). The page still has the text then, and must not store it again when it goes.
 */
export const draftStorage: DraftStorage = () => (window as { reslopeSignedOut?: boolean }).reslopeSignedOut ? { getItem: () => null, setItem() {} } : {
  getItem: key => localStorage.getItem(key),
  setItem: (key, text) => { if (text === "{}") localStorage.removeItem(key); else localStorage.setItem(key, text); },
};
try { dropOld(); } catch { /* Without storage there is nothing old. */ }
