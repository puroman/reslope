import { isRefused, type FeedClock } from "./feed";
import type { Person } from "./activity";
import { createPoll, followed } from "./poll";

export interface Like extends Person { id: string; createdAt: number; own: boolean }
export interface Likes { count: number; liked: boolean; activity?: Like[] }
export interface LikesSource { read(): Promise<Likes>; save(liked: boolean): Promise<Likes> }
export interface LikesState {
  likes: Likes;
  /** Whether the server has told us yet: "failed" means that it was asked and gave no answer. */
  known: "not yet" | "failed" | "yes";
  saving: boolean;
}

function checked(likes: Likes) {
  if (typeof likes?.count !== "number") throw new Error("Unreadable likes");
  return likes;
}

/** The likes of one artifact, and the reader's own. */
export function createLikes(source: LikesSource, clock: FeedClock) {
  const state = followed<LikesState>({ likes: { count: 0, liked: false }, known: "not yet", saving: false });
  const take = (likes: Likes) => state.set({ ...state.getState(), likes, known: "yes" });
  const poll = createPoll({ clock, every: { open: 60_000, closed: 60_000 }, ask: async () => checked(await source.read()), take,
    // What is known already stays usable when a later question fails, unless access is gone.
    failed(cause) { if (isRefused(cause) || state.getState().known !== "yes") state.set({ ...state.getState(), known: "failed" }); } });
  return {
    ...state, poll,
    /** Likes the artifact or takes the like back; asks again if that is not known. Answers whether it is newly liked. */
    async press() {
      const { likes: { liked }, known, saving } = state.getState();
      if (saving) return false;
      state.set({ ...state.getState(), saving: true });
      poll.discard();
      try {
        const answer = checked(await (known === "yes" ? source.save(!liked) : source.read()));
        poll.discard();
        take(answer);
        return known === "yes" && !liked && answer.liked;
      } finally { state.set({ ...state.getState(), saving: false }); }
    },
  };
}
