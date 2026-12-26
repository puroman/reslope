import type { CommentMessage, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { createComposer, type Composer } from "@reslope/ui/comments/core/composer";
import { createDiscussionFeed, isRefused, statusOf, threadWith, type DiscussionFeed, type FeedClock } from "@reslope/ui/comments/core/feed";
import { createUnread, nothingUnread } from "@reslope/ui/comments/core/unread";
import { openOnes, type ReaderAccess } from "@reslope/ui/comments/core/view";
import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useData, type CommentServer, type Library } from "@/data";
import { t } from "@/i18n";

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
  /** The reply that the person writes, in the thread that is open. */
  composer?: Composer;
  /** The last reply that did not go out, and why. */
  unsent?: { threadId: string; cause: unknown };
  /** The phone has no space for what the person writes. */
  unkept?: boolean;
  /** The last reply that the server has. */
  sent?: string;
  /** What came of the last thread that the person resolved or opened again. */
  said?: { key: number; text: string; action?: { label: string; onPress: () => void } };
}

/** Ends a question whose answer no longer counts. */
const ended = new Error("Ended");
/** For one thread a 404 says no more than that it is not there. */
const isForbidden = (cause: unknown) => isRefused(cause) && statusOf(cause) !== 404;
const notYet = async () => { throw new Error("This version of the app cannot do that yet"); };
function whyNot(cause: unknown) {
  const status = statusOf(cause);
  if (!status) return t("No answer from the server. Try again.");
  if (status === 409) return t("Somebody changed this thread. Try again.");
  if (status === 404) return t("This thread is gone.");
  return isRefused(cause) ? t("You can’t do that any more.") : t("The server had a problem. Try again in a moment.");
}

/** Follows the comments of an artifact while it is on the screen. What is unread is asked all that time, the lists only while somebody looks at them. */
export function createComments(connect: (signal: AbortSignal) => CommentServer, versionId: string, clock = phoneClock) {
  const listeners = new Set<() => void>();
  /** The lists that ask the server now, each with what stops it. */
  const running = new Map<DiscussionFeed, () => void>();
  let server: CommentServer, discussion: Discussion = {}, about: { scope: CommentScope; userId: string };
  /** Stops asking what is unread. Each time that begins again it is another one. */
  let stopAsking: (() => void) | undefined;
  /** Somebody looks at the lists. Each time they are opened it is another one. */
  let looking: object | undefined;

  function set(next: Discussion) {
    if (next.composer !== discussion.composer) discussion.composer?.stop();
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
      ...server, remove: notYet, react: notYet,
      // An answer that comes while the app is away still counts. A 403 can be about this change only, so the question that follows tells.
      setStatus: (...asked) => server.setStatus(...asked).catch(refused(cause => statusOf(cause) === 401)),
      list: (...asked) => heard(server.list(...asked)),
      access: scope => heard(server.access(scope), mayRead),
      thread: id => heard(server.thread(id), undefined, isForbidden),
      replies: (id, cursor) => server.replies(id, cursor).catch(refused(isForbidden)),
    }, clock, about.userId);
    /** Ends reading with this no, also while the app is away: without a network it could not ask again when it is back. */
    function refused(isNo: (cause: unknown) => boolean) {
      return (cause: unknown): never => {
        if (isNo(cause) && [discussion.open, discussion.resolved].includes(made)) refuse();
        throw cause;
      };
    }
    made.show(about.scope, { ...openOnes, status, sort: "activity" });
    // What is new is offered only above open ones that somebody reads. Otherwise the list draws itself anew.
    made.subscribe(() => {
      const { arrived, rows, loading, problem } = made.getState();
      aim();
      if (problem?.cause === ended) made.clearProblem();
      else if (arrived && !loading && !problem && (status === "resolved" || !rows.length)) void made.refresh();
    });
    return made;
  }

  /** Opens a thread of a list, or goes back to the list. What went wrong before that, or is still awaited, was about something else. */
  function choose(list: DiscussionFeed, row: CommentThreadDetail | null) {
    list.clearProblem();
    // What was written stays with its thread.
    if (discussion.composer?.getState().target) discussion.composer.leave();
    list.select(row);
    // Two rows can be tapped in the same moment.
    const other = list === discussion.open ? discussion.resolved : discussion.open;
    if (other?.getState().selected) other.select(null);
  }

  const chosen = () => discussion.open?.getState().selected ?? discussion.resolved?.getState().selected;

  function write() {
    const composer = createComposer({ clock, newId: randomUUID, store: server.drafts(about.userId, about.scope.siteId), outbox: {
      async send(target, text, id) {
        if (target.kind === "create") return notYet();
        const message: CommentMessage = await server.send(target, text, id).catch(cause => {
          if (statusOf(cause) === 401 && discussion.composer === composer) refuse();
          throw cause;
        });
        if (discussion.composer === composer) set({ ...discussion, sent: message.id });
        return { thread: target.thread, message };
      },
      latest: async ({ thread, message: { id } }) => (await threadWith(server, thread.thread.id, id)).messages.items.find(each => each.id === id),
      upload: () => { throw new Error("The app attaches no pictures"); },
      forget() {},
    } });
    composer.start(() => set({ ...discussion, unkept: true }));
    // Nothing comes back by itself. This only reads what there is.
    void composer.restore(() => false, server, about.userId);
    return composer;
  }

  /** The person writes in the thread that is open. A reply that is on its way comes first. */
  function aim() {
    const { composer } = discussion, thread = chosen(), { target, sending, drafts } = composer?.getState() ?? {};
    if (!composer || !thread?.permissions.canReply || sending || target) return;
    // The server had the reply already, and what was changed after that is a new wording of it.
    const old = drafts?.find(({ kind, threadId }) => kind === "edit" && threadId === thread.thread.id), message = thread.messages.items.find(({ id }) => id === old?.messageId);
    composer.open(message ? { kind: "edit", thread, message } : { kind: "reply", thread });
  }

  /** Sends what the person wrote in the open thread, and then shows that thread to its end. */
  async function send() {
    const { composer, open, resolved } = discussion, list = resolved?.getState().selected ? resolved : open, row = chosen(), sight = looking;
    if (!composer || !list || !row || list.getState().busy) return;
    const id = row.thread.id, isHere = () => discussion.composer === composer && looking === sight;
    set({ ...discussion, unsent: undefined, said: undefined });
    await list.occupy(async () => {
      try { await composer.send(); } catch (cause) {
        if (!isHere()) return;
        set({ ...discussion, unsent: { threadId: id, cause } });
        if (chosen()?.thread.id !== id) say(t("Your reply was not sent. It is still in its thread."));
        // The rights, or the thread itself, are others now.
        if (!isRefused(cause)) return;
      }
      await list.refresh();
    });
    const rest = () => { const now = list.getState().selected; return isHere() && !discussion.unsent && now?.thread.id === id && now.messages.nextCursor && !now.messages.items.some(each => each.id === discussion.sent); };
    while (rest() && await list.loadReplies());
  }

  /** The reply was changed somewhere else after this wording of it was begun: which of the two stays? */
  async function decide(mine: boolean) {
    const { composer } = discussion;
    if (mine) {
      composer?.acceptConflict();
      return send();
    }
    composer?.discard();
    set({ ...discussion, unsent: undefined });
    aim();
  }

  /** Shows a short message. */
  function say(text: string, action?: NonNullable<Discussion["said"]>["action"]) {
    set({ ...discussion, said: { key: (discussion.said?.key ?? 0) + 1, text, action } });
  }

  /** What was said is over. */
  function hush() { if (discussion.said) set({ ...discussion, said: undefined }); }

  /** Resolves a thread of a list, which closes it, or opens it again. */
  async function end(list: DiscussionFeed, row: CommentThreadDetail, resolved: boolean): Promise<void> {
    hush();
    if (list.getState().busy) return;
    const sight = looking;
    /** Not over another thread, nor after the comments were closed. */
    const tell: typeof say = (...what) => {
      const on = chosen();
      if (discussion.canRead && looking === sight && (!on || on.thread.id === row.thread.id)) say(...what);
    };
    const done = await list.setEnded(row, resolved), { problem, selected } = list.getState();
    if (!done) {
      list.clearProblem();
      // The thread that is open has its button. After a 409 its copy here is too old to try again.
      const again = selected || isRefused(problem?.cause) || statusOf(problem?.cause) === 409 ? undefined : { label: t("Try again"), onPress: () => void end(list, row, resolved) };
      if (problem) tell(whyNot(problem.cause), again);
      return;
    }
    const { thread, thread: { resolution } } = done, by = resolution.status === "resolved" && resolution.resolvedBy !== about.userId ? resolution.resolvedByDisplayName || t("Participant") : undefined;
    if (resolved && selected?.thread.id === thread.id) choose(list, null);
    drawAnew(list === discussion.open ? discussion.resolved : discussion.open);
    if (!resolved) tell(t("Open again"));
    // Its own answer may have been lost, and then it was this person who was faster.
    else if (done.already && by) tell(t("Already resolved by {name}", { name: by }));
    else tell(t("Resolved"), row.permissions.canReopen ? { label: t("Undo"), onPress: () => void end(list, { ...row, thread }, false) } : undefined);
  }

  /** An answer changes nothing once the artifact was left or the app went away, and nothing more is asked. */
  async function need<T>(answer: Promise<T>) {
    const run = stopAsking;
    try { return await answer; } finally { if (run !== stopAsking) throw ended; }
  }

  const mayRead = ({ canRead, userId }: ReaderAccess) => canRead && userId === about.userId;

  /** The answer to a list. A no counts even if that list was stopped meanwhile: the list itself forgets it then. */
  async function heard<T>(answer: Promise<T>, yes = (_: T) => true, isNo = isRefused) {
    try {
      const value = await need(answer);
      if (!yes(value)) refuse();
      return value;
    } catch (cause) {
      if (isNo(cause)) refuse();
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
    set({ ...discussion, canRead: true, problem: undefined, open: discussion.open ?? feed("open"), resolved: discussion.resolved ?? feed("resolved"), composer: discussion.composer ?? write() });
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
      const { remove } = AppState.addEventListener("change", () => {
        // The system can end the app any time from now on.
        if (!clock.visible()) discussion.composer?.store();
        ask(clock.visible() && discussion.canRead !== false);
      });
      return () => { remove(); ask(false); stop.abort(); set({}); };
    },
    /** Asks again at once whether the person may read them. By itself that waits longer after every failure. */
    again: () => enter().then(may => { if (!may) refuse(); }, () => {}),
    choose,
    end,
    send,
    decide,
    hush,
    people: (scope: CommentScope, word: string) => server.people(scope, word),
    picture: (id: string, signal: AbortSignal) => server.picture(id, signal),
    /** The person opens or closes the comments. */
    look(on: boolean) {
      looking = on ? {} : undefined;
      unread.poll.watched(on);
      if (!on) for (const list of [discussion.open, discussion.resolved]) if (list) choose(list, null);
      set(on ? discussion : { ...discussion, withResolved: false, said: undefined });
      if (on) drawAnew(discussion.open);
    },
    showResolved(on: boolean) {
      set({ ...discussion, withResolved: on });
      if (on) drawAnew(discussion.resolved);
    },
  };
}

/** The comments of the artifact on the screen, for as long as it is there. `versionId` is the version that the person sees, if they see one. */
export function useComments(library: Library, slug: string, versionId = "") {
  const { commentServer } = useData();
  const comments = useMemo(() => createComments(signal => commentServer(library, slug, signal), versionId), [commentServer, library, slug, versionId]);
  useEffect(() => versionId ? comments.start() : undefined, [comments, versionId]);
  return comments;
}

/** How many of them are unread, and nothing while the server does not let the person read them. */
export function useUnread({ subscribe, now, unread }: ReturnType<typeof createComments>) {
  const { canRead } = useSyncExternalStore(subscribe, now), { messages, hasMore } = useSyncExternalStore(unread.subscribe, unread.getState);
  return canRead ? { count: messages.length, text: `${messages.length}${hasMore ? "+" : ""}` } : undefined;
}
