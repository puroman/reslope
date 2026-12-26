import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { createDiscussionFeed, isRefused, type DiscussionFeed, type FeedClock } from "@reslope/ui/comments/core/feed";
import { createUnread, nothingUnread } from "@reslope/ui/comments/core/unread";
import { openOnes } from "@reslope/ui/comments/core/view";
import { AppState } from "react-native";
import type { CommentServer } from "@/data";

/** Nothing runs while the app is not in front. */
export const phoneClock: FeedClock = {
  now: () => Date.now(),
  after(ms, run) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
  visible: () => AppState.currentState === "active",
};

/** What the server has said about the comments of an artifact. */
export interface Discussion {
  /** Whether this person may read them. Nothing until the server has said it. */
  canRead?: boolean;
  /** The lists, once the person may read. */
  open?: DiscussionFeed;
  resolved?: DiscussionFeed;
}

/** Ends a question whose answer no longer counts. */
const ended = new Error("Ended");
const notYet = async () => { throw new Error("This version of the app only reads comments"); };

/** Follows the comments of an artifact while it is on the screen. What is unread is asked all that time, the lists only while somebody looks at them. */
export function createComments(server: CommentServer, versionId: string, clock = phoneClock) {
  const listeners = new Set<() => void>();
  /** The lists that ask the server now, each with what stops it. */
  const running = new Map<DiscussionFeed, () => void>();
  let discussion: Discussion = {}, about: { scope: CommentScope; userId: string };
  /** Stops asking what is unread. Each time that begins again it is another one. */
  let stopAsking: (() => void) | undefined, looking = false, withResolved = false;

  function set(next: Discussion) {
    discussion = next;
    follow();
    for (const listener of listeners) listener();
  }

  function follow() {
    const { canRead, open, resolved } = discussion, looks = Boolean(stopAsking && canRead && looking);
    for (const [feed, wanted] of [[open, looks], [resolved, looks && withResolved]] as const) {
      if (!feed || running.has(feed) === wanted) continue;
      if (wanted) running.set(feed, feed.start({ unreadByGuest: () => false, identityChanged: refuse, selectionLost() {} }));
      else {
        running.get(feed)!();
        running.delete(feed);
      }
    }
  }

  function halt() {
    stopAsking?.();
    stopAsking = undefined;
    follow();
  }

  /** The server says no: nothing more is asked until the artifact is opened again. */
  function refuse() {
    halt();
    set({ canRead: false });
  }

  function feed(status: "open" | "resolved") {
    const made = createDiscussionFeed({ ...server, setStatus: notYet, remove: notYet, react: notYet }, clock, about.userId);
    made.show(about.scope, { ...openOnes, status, sort: "activity" });
    return made;
  }

  /** False if this person may not read the comments, or the server has none. Throws without an answer. */
  async function enter(need: <T>(answer: Promise<T>) => Promise<T>) {
    try {
      const { siteId, userId } = await need(server.who()), scope: CommentScope = { siteId, versionId, entry: { kind: "main" } };
      const access = await need(server.access(scope));
      if (!access.canRead || access.userId !== userId) return false;
      about = { scope, userId };
    } catch (cause) {
      if (isRefused(cause)) return false;
      throw cause;
    }
    // The lists stay if this is asked again.
    set({ canRead: true, open: discussion.open ?? feed("open"), resolved: discussion.resolved ?? feed("resolved") });
    return true;
  }

  // Its poll waits longer after every failure, also of `enter`.
  const unread = createUnread({
    async read() {
      const run = stopAsking;
      /** An answer changes nothing once the artifact was left or the app went away, and nothing more is asked. */
      const need = async <T>(answer: Promise<T>) => {
        try { return await answer; } finally { if (run !== stopAsking || !clock.visible()) throw ended; }
      };
      if (!discussion.canRead && !await enter(need)) {
        refuse();
        return nothingUnread;
      }
      try { return await need(server.unread(about.scope)); } catch (cause) {
        // Perhaps the person may not read them any more. The next time asks for that first.
        if (isRefused(cause)) set({ ...discussion, canRead: undefined });
        throw cause;
      }
    },
    mark: read => server.markRead(about.scope, about.userId, read),
  }, clock, null);

  return {
    now: () => discussion,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** `getState().messages` are the unread ones, and `see` takes those that were on the screen. */
    unread,
    /** The artifact is on the screen, until the function that this gives is called. */
    start() {
      stopAsking = unread.poll.start();
      follow();
      const { remove } = AppState.addEventListener("change", () => {
        if (stopAsking) {
          stopAsking();
          // What was on its way is asked again, from the beginning.
          if (clock.visible()) stopAsking = unread.poll.start();
        }
        for (const feed of running.keys()) feed.visibilityChanged();
      });
      return () => { remove(); halt(); };
    },
    /** The person opens or closes the comments. */
    look(on: boolean) {
      looking = on;
      unread.poll.watched(on);
      follow();
    },
    showResolved(on: boolean) {
      withResolved = on;
      follow();
    },
  };
}
