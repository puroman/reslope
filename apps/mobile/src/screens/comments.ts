import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { createDiscussionFeed, isRefused, type DiscussionFeed, type FeedClock } from "@reslope/ui/comments/core/feed";
import { createUnread, nothingUnread } from "@reslope/ui/comments/core/unread";
import { openOnes } from "@reslope/ui/comments/core/view";
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { useData, type CommentServer, type Library } from "@/data";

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
  /** Why the server has not said it. */
  problem?: unknown;
  /** The lists, once the person may read. */
  open?: DiscussionFeed;
  resolved?: DiscussionFeed;
  /** The person wants to see the resolved ones too, until they close the comments. */
  withResolved?: boolean;
}

/** Ends a question whose answer no longer counts. */
const ended = new Error("Ended");
const notYet = async () => { throw new Error("This version of the app only reads comments"); };

/** Follows the comments of an artifact while it is on the screen. What is unread is asked all that time, the lists only while somebody looks at them. */
export function createComments(connect: (signal: AbortSignal) => CommentServer, versionId: string, clock = phoneClock) {
  const listeners = new Set<() => void>();
  /** The lists that ask the server now, each with what stops it. */
  const running = new Map<DiscussionFeed, () => void>();
  let server: CommentServer, discussion: Discussion = {}, about: { scope: CommentScope; userId: string };
  /** Stops asking what is unread. Each time that begins again it is another one. */
  let stopAsking: (() => void) | undefined, looking = false;

  function set(next: Discussion) {
    discussion = next;
    follow();
    for (const listener of listeners) listener();
  }

  function follow() {
    const { canRead, open, resolved, withResolved = false } = discussion, looks = Boolean(stopAsking && canRead && looking);
    for (const [feed, wanted] of [[open, looks], [resolved, looks && withResolved]] as const) {
      if (!feed || running.has(feed) === wanted) continue;
      if (wanted) running.set(feed, feed.start({ unreadByGuest: () => false, identityChanged() {}, selectionLost() {} }));
      else {
        running.get(feed)!();
        running.delete(feed);
      }
    }
  }

  /** By itself a list that was drawn before only counts what is new. */
  function drawAnew(feed?: DiscussionFeed) { if (feed?.getState().drawn) void feed.refresh(); }

  /** Asks what is unread from the beginning, or nothing more. */
  function ask(on: boolean) {
    stopAsking?.();
    stopAsking = on ? unread.poll.start() : undefined;
    follow();
  }

  /** The server says no, to whatever it was asked: the lists go, and nothing more is asked until the artifact is opened again. */
  function refuse() {
    ask(false);
    set({ canRead: false });
  }

  function feed(status: "open" | "resolved") {
    const made = createDiscussionFeed({
      ...server, setStatus: notYet, remove: notYet, react: notYet,
      list: (...asked) => heard(server.list(...asked)),
      access: scope => heard(server.access(scope), ({ canRead, userId }) => canRead && userId === about.userId),
    }, clock, about.userId);
    made.show(about.scope, { ...openOnes, status, sort: "activity" });
    // What is new is offered only above open ones that somebody reads. Otherwise the list draws itself anew.
    made.subscribe(() => {
      const { arrived, rows, loading, problem } = made.getState();
      if (arrived && !loading && !problem && (status === "resolved" || !rows.length)) void made.refresh();
    });
    return made;
  }

  /** An answer changes nothing once the artifact was left or the app went away, and nothing more is asked. */
  async function need<T>(answer: Promise<T>) {
    const run = stopAsking;
    try { return await answer; } finally { if (run !== stopAsking) throw ended; }
  }

  /** The answer to a list. A no counts even if that list was stopped meanwhile: the list itself forgets it then. */
  async function heard<T>(answer: Promise<T>, yes = (_: T) => true) {
    try {
      const value = await need(answer);
      if (!yes(value)) refuse();
      return value;
    } catch (cause) {
      if (isRefused(cause)) refuse();
      throw cause;
    }
  }

  /** False if this person may not read the comments, or the server has none. Throws without an answer. */
  async function enter() {
    try {
      const { siteId, userId } = await need(server.who()), scope: CommentScope = { siteId, versionId, entry: { kind: "main" } };
      const access = await need(server.access(scope));
      if (!access.canRead || access.userId !== userId) return false;
      about = { scope, userId };
    } catch (cause) {
      if (isRefused(cause)) return false;
      if (cause !== ended) set({ ...discussion, problem: cause });
      throw cause;
    }
    // The lists stay if this is asked again.
    set({ ...discussion, canRead: true, problem: undefined, open: discussion.open ?? feed("open"), resolved: discussion.resolved ?? feed("resolved") });
    return true;
  }

  async function progress(question: () => ReturnType<CommentServer["unread"]>) {
    if (!discussion.canRead && !await enter()) {
      refuse();
      return nothingUnread;
    }
    try { return await need(question()); } catch (cause) {
      // Perhaps the person may not read them any more. The next time asks for that first.
      if (isRefused(cause)) set({ ...discussion, canRead: undefined });
      throw cause;
    }
  }

  // Its poll waits longer after every failure, also of `enter`.
  const unread = createUnread({
    read: () => progress(() => server.unread(about.scope)),
    mark: read => progress(() => server.markRead(about.scope, about.userId, read)),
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
      const stop = new AbortController();
      server = connect(stop.signal);
      ask(true);
      // While the app is away the artifact counts as left. The lists keep their rows.
      const { remove } = AppState.addEventListener("change", () => ask(clock.visible() && discussion.canRead !== false));
      return () => { remove(); ask(false); stop.abort(); set({}); };
    },
    /** Asks again at once whether the person may read them. By itself that waits longer after every failure. */
    again: () => enter().then(may => { if (!may) refuse(); }, () => {}),
    /** The person opens or closes the comments. */
    look(on: boolean) {
      looking = on;
      unread.poll.watched(on);
      if (!on) for (const list of [discussion.open, discussion.resolved]) list?.select(null);
      set(on ? discussion : { ...discussion, withResolved: false });
      if (on) drawAnew(discussion.open);
    },
    showResolved(on: boolean) {
      set({ ...discussion, withResolved: on });
      if (on) drawAnew(discussion.resolved);
    },
  };
}

/** The comments of the artifact on the screen, for as long as it is there. `versionId` is the version that the person sees. */
export function useComments(library: Library, slug: string, versionId: string) {
  const { commentServer } = useData();
  const comments = useMemo(() => createComments(signal => commentServer(library, slug, signal), versionId), [commentServer, library, slug, versionId]);
  useEffect(() => comments.start(), [comments]);
  return comments;
}
