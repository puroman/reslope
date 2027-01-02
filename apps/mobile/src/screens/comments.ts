import type { CommentAnchor, CommentAttachment, CommentMessage, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { CommentMention } from "@reslope/contracts/discussions/mention-types";
import { createComposer, type Composer, type Target, type Text } from "@reslope/ui/comments/core/composer";
import { draftKey, hasContent, type Draft, type DraftStore } from "@reslope/ui/comments/core/drafts";
import { createDiscussionFeed, isRefused, statusOf, threadWith, type DiscussionFeed, type FeedClock } from "@reslope/ui/comments/core/feed";
import { MOST_IMAGES, pickImages } from "@reslope/ui/comments/core/images";
import { createOverview, type Pin, type PlacedDraft } from "@reslope/ui/comments/core/overview";
import { createUnread, nothingUnread } from "@reslope/ui/comments/core/unread";
import { openOnes, opensHere, type ReaderAccess } from "@reslope/ui/comments/core/view";
import { randomUUID } from "expo-crypto";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useData, type CommentServer, type Library, type ShareLink, type Unopened } from "@/data";
import { t } from "@/i18n";
import type { Picture } from "@/pictures";
import { onActivity } from "@/screens/return";

/** Nothing runs while the app is not in front. */
export const phoneClock: FeedClock = {
  now: () => Date.now(),
  after(ms, run) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
  visible: () => AppState.currentState === "active",
};

/** What somebody would see change in a comment. */
const wordingOf = ({ body, mentions = [] }: { body: string; mentions?: CommentMention[] }, images: CommentAttachment[] = []) => JSON.stringify([body.trim(), mentions.map(({ userId, start }) => [userId, start]), images.map(({ id }) => id)]);
/** The server does not have a picture of this comment any more, or not for this discussion. It has not saved the comment then. */
const isPictureLost = (cause: unknown) => (cause as { reason?: unknown } | undefined)?.reason === "image_unavailable";
/** That was so at the last try, and since then the person has taken none away. The server does not say which one it is. */
export const hasLostPicture = ({ images }: Text, unsent?: { text: Text; cause: unknown }) => isPictureLost(unsent?.cause) && unsent!.text.images.every(({ id }) => images.some(each => each.id === id));

/** The person adds this emoji to a comment, or takes it back. */
export interface Reacting { message: string; emoji: string; reacted: boolean }

/** What the server has said about the comments of an artifact. */
export interface Discussion {
  /** Whether this person may read them. Nothing until the server has said it. */
  canRead?: boolean;
  /** The server has never let the person in. */
  barred?: boolean;
  /** Why the server has not said it. */
  problem?: unknown;
  /** The lists, once the person may read. */
  open?: DiscussionFeed;
  resolved?: DiscussionFeed;
  /** The person wants to see the resolved ones too, until they close the comments. */
  withResolved?: boolean;
  /** The comment that the person came for, until they leave its thread or close the comments. `problem`: its thread did not come, or is gone. */
  goal?: { thread: string; message?: string; problem?: unknown };
  /** What the person writes in the thread that is open, or was until it was gone. */
  composer?: Composer;
  /** What was open when the person closed the comments. It is still to be seen while they slide away. */
  last?: { list: DiscussionFeed; row: CommentThreadDetail; composer?: Composer };
  /** What they write as a new comment, once the server has said whether they may. */
  fresh?: Composer;
  /** What waits to be sent, the newest first. Not what is in the field for a new comment. */
  begun?: Draft[];
  /** What did not go out at the last try, and why, by where it was written. */
  unsent?: ReadonlyMap<Composer, { text: Text; cause: unknown } | undefined>;
  /** The phone has no space for what the person writes. */
  unkept?: boolean;
  /** The last reply that the server has. */
  sent?: string;
  /** A tap on an emoji that the server has not answered yet. */
  reacting?: Reacting;
  /** What came of the last thread that the person resolved or opened again. */
  said?: { key: number; text: string; action?: { label: string; onPress: () => void } };
}

/** Where a text goes on that was begun in this thread. The comment that it changes may not have been loaded yet. */
const targetOf = (thread: CommentThreadDetail, draft?: Draft): Target => draft?.kind !== "edit" ? { kind: "reply", thread }
  : { kind: "edit", thread, message: { ...thread.messages.items[0]!, attachments: thread.messages.items.find(({ id }) => id === draft.messageId)?.attachments, id: draft.messageId!, content: { state: "visible", body: "" } } };

/** Ends a question whose answer no longer counts. */
const ended = new Error("Ended");
/** For one thread a 404 says no more than that it is not there. */
const isForbidden = (cause: unknown) => isRefused(cause) && statusOf(cause) !== 404;
const isSignedOut = (cause: unknown) => statusOf(cause) === 401;
function whyNot(cause: unknown) {
  const status = statusOf(cause);
  if (!status) return t("No answer from the server. Try again.");
  if (status === 409) return t("Somebody changed this thread. Try again.");
  if (status === 404) return t("This thread is gone.");
  return isRefused(cause) ? t("You can’t do that any more.") : t("The server had a problem. Try again in a moment.");
}

/** The artifacts on the screen. What an earlier visit has sent in a thread, or as a new comment, can still be on its way, and they hear what became
    of it. A no is written into the drafts: `store` puts there what was typed before that, and `hear` reads them after it. */
const visits = new Set<{ store: (threadId?: string) => void; hear: (from: Composer, threadId?: string) => void }>();

/** Follows the comments of an artifact while it is on the screen. What is unread is asked all that time, the lists only while somebody looks at them.
    With `link` they are those of that link and never the artifact's own. */
export function createComments(connect: (signal: AbortSignal) => CommentServer, versionId: string, clock = phoneClock, link?: ShareLink) {
  const listeners = new Set<() => void>();
  /** The lists that ask the server now, each with what stops it. */
  const running = new Map<DiscussionFeed, () => void>();
  /** What the person writes, by its thread: from the first look at that thread until the artifact is left. A new comment has none. */
  const composers = new Map<string | undefined, Composer>();
  let server: CommentServer, discussion: Discussion = {}, about: { scope: CommentScope; userId: string; anchor?: CommentAnchor };
  /** Stops asking what is unread. Each time that begins again it is another one. */
  let stopAsking: (() => void) | undefined;
  let focused = true;
  /** Somebody looks at the lists. Each time they are opened it is another one. */
  let looking: object | undefined;
  /** The last message that the server took. It counts once all that the person wrote has gone out. */
  let taken: string | undefined;
  /** The comments with a change that the server was sent and did not confirm. It may have it, or get it later. */
  const unsure = new Set<string>();
  /** What the person has sent while its pictures were on their way. Each goes once, when the last one is there. */
  const waits = new Set<Composer>();
  /** The pictures of a text that is not sent whose files are still on the phone, by what the composer calls their upload, and then by the server's id. They are shown from there. */
  const files = new Map<string, Picture>();
  /** The pictures that the server does not have any more. */
  const gone = new Set<string>();
  /** The person has tapped a pin, and this opens what it stands for once the comments are open. */
  let goTo: Pin | undefined, /** Of two taps the last one counts. */ tapped: Pin | undefined;
  /** What the next new comment is about, if the artifact's page or the person has named it. */
  let place: CommentAnchor | undefined;

  function set(next: Discussion) {
    discussion = next;
    follow();
    for (const listener of listeners) listener();
  }

  function follow() {
    const { canRead, open, resolved, withResolved = false } = discussion, looks = Boolean(stopAsking && canRead && looking);
    for (const [feed, wanted] of [[open, looks], [resolved, looks && withResolved]] as const) {
      if (!feed || running.has(feed) === wanted) continue;
      if (wanted) running.set(feed, feed.start({ unreadByGuest: () => false, identityChanged() {}, selectionLost(problem) { if (discussion.goal) set({ ...discussion, goal: { ...discussion.goal, problem } }); } }));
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
    void seek();
  }

  /** The server says no, to whatever it was asked: the lists go, and nothing more is asked until the artifact is opened again. */
  function refuse() {
    ask(false);
    close({ canRead: false, ...(about ? {} : { barred: true }) });
    collect();
  }

  /** Whether this is written in the discussion on the screen. Another one under the same artifact has other readers. Those of a link stay
      the same in every version. */
  const isOurs = (scope: CommentScope) => opensHere({ ...scope, versionId: about.scope.versionId }, about.scope, false);

  /** What this person has begun to write in this discussion. What they began in another one stays as it is, and is not to be seen here. */
  function shelf(): DraftStore {
    const drafts = server.drafts(about.userId, about.scope.siteId);
    return { read: () => drafts.read().filter(({ scope }) => isOurs(scope)), write: ours => drafts.write([...drafts.read().filter(({ scope }) => !isOurs(scope)), ...ours]) };
  }

  /** A thread that the lists may not have. One of another discussion counts as gone. */
  async function threadOf(id: string) {
    const row = await server.thread(id);
    if (!isOurs(row.space)) throw Object.assign(new Error("Another discussion"), { status: 404 });
    return row;
  }

  /** It keeps what was written, and does not go by itself any more. */
  function halt(composer: Composer) {
    waits.delete(composer);
    composer.stop();
  }

  /** Nobody writes any more. What was written is kept. */
  function close(next: Discussion) {
    for (const composer of composers.values()) halt(composer);
    composers.clear();
    for (const file of files.values()) file.drop();
    files.clear();
    set(next);
  }

  /** Ends reading with this no, also while the app is away: without a network it could not ask again when it is back. */
  const refused = (isNo: (cause: unknown) => boolean, isHere: () => boolean) => (cause: unknown): never => {
    if (isNo(cause) && isHere()) refuse();
    throw cause;
  };

  function feed(status: "open" | "resolved") {
    const isHere = () => [discussion.open, discussion.resolved].includes(made), made: DiscussionFeed = createDiscussionFeed({
      ...server,
      // Its answer may have been lost, or somebody was faster: then it is done.
      remove: (row, message) => server.remove(row, message).catch(async cause => {
        const now = [403, 404, 409].includes(statusOf(cause)) && await threadWith(server, row.thread.id, message.id).catch(() => undefined);
        if (!now || now.messages.items.find(({ id }) => id === message.id)?.content.state !== "deleted") refused(isSignedOut, isHere)(cause);
      }),
      // An answer that comes while the app is away still counts. A 403 can be about this change only, so the question that follows tells.
      setStatus: (...asked) => server.setStatus(...asked).catch(refused(isSignedOut, isHere)),
      react: (...asked) => server.react(...asked).catch(refused(isSignedOut, isHere)),
      list: (...asked) => heard(server.list(...asked)),
      access: scope => heard(server.access(scope), mayRead),
      thread: id => heard(server.thread(id), undefined, isForbidden),
      replies: (id, cursor) => server.replies(id, cursor).catch(refused(isForbidden, isHere)),
    }, clock, about.userId);
    made.show(about.scope, { ...openOnes, status, sort: "activity" });
    made.subscribe(goOn);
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
    discussion.composer?.save();
    list.select(row);
    // Two rows can be tapped in the same moment.
    const other = list === discussion.open ? discussion.resolved : discussion.open;
    if (other?.getState().selected) other.select(null);
    if (!row) set({ ...discussion, composer: undefined, goal: undefined });
  }

  /** Opens a thread that the lists may not have. */
  function show(row: CommentThreadDetail) {
    const { status } = row.thread.resolution;
    if (status === "resolved") set({ ...discussion, withResolved: true });
    choose(discussion[status]!, row);
  }

  /** Opens the thread that the person came for, wherever the lists have it, and loads its replies up to the comment. When the app comes back before that, it goes on from what is there. */
  async function seek() {
    if (!discussion.goal || !stopAsking || !looking) return;
    const { thread, message } = discussion.goal, goal = chosen() ? discussion.goal : { thread, message }, isHere = () => discussion.goal === goal;
    try {
      if (!chosen()) {
        set({ ...discussion, goal });
        if (!discussion.canRead && !await enter()) return refuse();
        const row = await threadOf(thread);
        if (!isHere()) return;
        show(row);
      }
      const list = discussion.resolved?.getState().selected ? discussion.resolved : discussion.open!, rest = () => {
        const now = chosen()?.messages;
        return message && isHere() && stopAsking && now?.nextCursor && !now.items.some(({ id }) => id === message);
      };
      // What failed because the app was away is asked once more.
      for (let run: object | undefined, came = false; rest() && (came || run !== stopAsking);) {
        run = stopAsking;
        list.clearProblem();
        came = await list.loadReplies();
      }
    } catch (cause) {
      if (!isHere()) return;
      if (isForbidden(cause)) refuse();
      else set({ ...discussion, goal: { ...goal, problem: cause } });
    }
  }

  const chosen = () => discussion.open?.getState().selected ?? discussion.resolved?.getState().selected;

  const isKept = (composer: Composer) => [...composers.values()].includes(composer);
  const tried = (composer: Composer, unsent?: { text: Text; cause: unknown }) => new Map(discussion.unsent).set(composer, unsent);

  /** A new comment that was begun in another version is asked for there first: its answer may have been lost. If that version has none and
      takes none, it goes to the version on the screen, as the same request. So no server can have it twice, also not one that refuses before it looks. */
  async function create(...[target, text, id]: Parameters<CommentServer["create"]>) {
    try { return await server.create(target, text, id); } catch (cause) {
      const { scope, anchor } = about;
      if (target.scope.versionId === scope.versionId || !anchor || ![403, 404, 409].includes(statusOf(cause))) throw cause;
      // It knows this request, but not from here. So it may have the comment in yet another version, and that is no refusal: the id stays.
      return server.create({ kind: "create", scope, anchor }, text, id).catch(other => { throw statusOf(other) === 409 && !isPictureLost(other) ? new Error("The server has this request") : other; });
    }
  }

  function write(threadId?: string) {
    const drafts = shelf(), isHere = () => composers.get(threadId) === composer;
    // The others can change what is theirs meanwhile, also one of an earlier visit that still waits for its answer.
    // And what this one has only read is not written back: it may have been sent since.
    const wording = (own: Draft[]) => JSON.stringify(own.map(each => [draftKey(each), each.body, each.mentions, each.attachments, each.requestId]));
    const isOwn = (each: Draft) => each.threadId === threadId;
    // A new comment whose answer was lost goes on as a new wording in the thread that it began. It is kept as the request that it was, and
    // so it is never taken for a reply in that thread. Asked again, the server says that it has the comment.
    let last = "", begun: Omit<Draft, "body" | "updatedAt">;
    const store = {
      read() {
        const own = drafts.read().filter(isOwn);
        last = wording(own);
        return own;
      },
      write(own: Draft[]) {
        // In a later visit the person may have changed what this one has begun.
        if (wording(own) === last || !own.every(isOwn) && !isHere()) return;
        drafts.write([...drafts.read().filter(each => !isOwn(each)), ...own.map(each => isOwn(each) ? each : { ...begun, body: each.body, mentions: each.mentions, attachments: each.attachments, updatedAt: each.updatedAt })]);
        last = wording(own);
      },
    };
    const composer: Composer = createComposer({ clock, newId: randomUUID, store, outbox: {
      async send(target, text, id) {
        if (target.kind === "create") begun = { ...target, requestId: id, sent: { body: text.body, bodyFormat: text.format, mentions: text.mentions, attachments: text.images } };
        if (target.kind === "edit") unsure.add(target.message.id);
        const no = (cause: unknown) => { visits.forEach(({ store }) => store(threadId)); return refused(isSignedOut, isHere)(cause); };
        const thread = target.kind === "create" ? await create(target, text, id).catch(no) : target.thread;
        const message = target.kind === "create" ? thread.messages.items[0]! : await server.send(target, text, id).catch(no);
        // If the artifact was left meanwhile, the composer does not find it by itself.
        if (target.kind === "edit" && !threadId && !isHere()) drafts.write(drafts.read().filter(each => each.requestId !== begun.requestId || wordingOf(each, each.attachments) !== wordingOf(text, text.images)));
        release(text.images);
        taken = message.id;
        unsure.delete(message.id);
        return { thread, message };
      },
      latest: async ({ thread: { thread }, message: { id } }) => (await threadWith(server, thread.id, id).catch(refused(isForbidden, isHere))).messages.items.find(each => each.id === id),
      upload(scope, file) {
        const stop = new AbortController(), picture = file as Picture;
        // After a no it stays as it was, for another try.
        const done = server.upload(scope, file, stop.signal).then(answer => { if (!stop.signal.aborted) call(picture, answer.image.id); return answer; }, refused(isSignedOut, isHere));
        return { done, cancel() { stop.abort(); call(picture); picture.drop(); } };
      },
      forget: ({ id }) => forgetPictures([id]),
    } });
    composer.start(() => set({ ...discussion, unkept: true }));
    composer.subscribe(goOn);
    // Nothing comes back by itself. This only reads what there is.
    void composer.restore(() => false, server, about.userId);
    composers.set(threadId, composer);
    return composer;
  }

  /** Pictures that no comment gets any more. Without an answer the server deletes them a week after they came. It keeps those that a comment has. */
  function forgetPictures(ids: Iterable<string>) {
    for (const id of ids) {
      release([{ id }]);
      void server.forget(id).catch(() => {});
    }
  }

  /** Gives this file another name, or none. */
  function call(file: Picture, id?: string) {
    for (const [name, each] of files) if (each === file) files.delete(name);
    if (id) files.set(id, file);
  }

  /** The phone needs the files of these no more. */
  function release(images: { id: string }[]) {
    for (const { id } of images) {
      files.get(id)?.drop();
      files.delete(id);
    }
  }

  /** The person chooses pictures for what they write, or one `instead` of a picture that is gone. Gives how many of them the phone cannot read. */
  async function add(composer: Composer, instead?: CommentAttachment): Promise<number> {
    const count = () => { const { text, uploads } = composer.getState(); return text.images.length + uploads.length; }, { target } = composer.getState();
    const chosen = await server.choose!(instead ? 1 : MOST_IMAGES - count()), readable = chosen.filter(each => each !== undefined);
    const now = composer.getState(), isOpen = isKept(composer) && now.target === target && !now.sending && !waits.has(composer);
    if (isOpen && instead && readable.length) composer.removeImage(instead);
    const { accepted } = pickImages(isOpen ? readable : [], count());
    composer.addImages(accepted);
    composer.getState().uploads.slice(now.uploads.length).forEach(({ id }, at) => files.set(id, accepted[at] as Picture));
    for (const file of readable) if (!accepted.includes(file)) file.drop();
    return isOpen ? chosen.length - accepted.length : 0;
  }

  /** The address of a picture that the person has put into a text. */
  async function addressOf(id: string, signal: AbortSignal) {
    const file = files.get(id);
    if (file) return file.uri;
    try { return await server.picture(id, signal); } catch (cause) {
      if (statusOf(cause) === 404 && !gone.has(id)) {
        gone.add(id);
        set({ ...discussion });
      }
      throw cause;
    }
  }

  /** Whether it has a picture that the server does not have any more. */
  const lacks = (composer: Composer) => { const { text } = composer.getState(); return text.images.some(({ id }) => gone.has(id)) || hasLostPicture(text, discussion.unsent?.get(composer)); };

  /** It is about a place in another version, or has pictures, which the server takes only there. Here it would lose them, so it waits, unless the server may have it already. */
  const isAway = ({ threadId, requestId, scope, anchor, attachments }: Draft) => !threadId && !requestId && scope.versionId !== about.scope.versionId && anchor !== undefined && (Boolean(attachments?.length) || anchor.kind !== "document" || anchor.filePath !== about.anchor?.filePath);

  /** The person writes a new comment, about the whole artifact if no place is named. What they began before goes on: at its own
      place in this version, and from another version here if it has no place, or if the server may have it there: `create` asks for that. */
  function begin() {
    const access = discussion.open?.getState().access, { scope } = about;
    if (!access || !(place ?? about.anchor)) return;
    const composer = discussion.fresh ?? write(), { target, sending, drafts } = composer.getState(), draft = drafts?.reduce<Draft | undefined>((last, each) => isAway(each) || last && last.updatedAt >= each.updatedAt ? last : each, undefined);
    if (composer !== discussion.fresh) set({ ...discussion, fresh: composer });
    if (sending || target && !place) return;
    const named = place;
    place = undefined;
    // A new wording of one that the server has goes first.
    if (target?.kind === "edit") return;
    if (named) composer.open({ kind: "create", scope, anchor: named });
    else composer.open(placeOf(draft), draft);
  }

  const placeOf = (draft?: Draft): Target & { kind: "create" } => ({ kind: "create", scope: about.scope, anchor: about.anchor!, ...draft?.anchor && (draft.scope.versionId === about.scope.versionId || draft.requestId) && { scope: draft.scope, anchor: draft.anchor } });

  /** Finds what waits to be sent. Once a link has ended, the person can still copy it: nothing else shows it. */
  function collect() {
    if (!discussion.canRead && !(link && about)) return;
    const { fresh, begun = [] } = discussion, target = fresh?.getState().target, here = target?.kind === "create" && draftKey(target);
    const all = shelf().read().filter(each => !composers.get(each.threadId)?.getState().sending && (each.threadId || target?.kind !== "edit" && draftKey(each) !== here));
    if (JSON.stringify(all) !== JSON.stringify(begun)) set({ ...discussion, begun: all });
  }

  /** The person goes on with something that waits: in its thread, or in the field for a new comment. False if its thread is gone.
      `visit` opens the version of its place, and says why not. */
  async function resume(draft: Draft, visit?: (draft: Draft) => Promise<{ reason: Unopened } | undefined>): Promise<boolean> {
    const { fresh } = discussion, { threadId } = draft, sight = looking, isHere = () => looking === sight && !chosen();
    hush();
    if (!threadId) {
      if (isUploading(fresh)) return true;
      const away = isAway(draft), refused = away ? await visit?.(draft) : undefined;
      if (away && !refused || !isHere()) return true;
      if (refused && refused.reason !== "missing") {
        say(t("Couldn’t open that version"));
        return true;
      }
      const target = placeOf(draft), key = draftKey(target), waits = key !== draftKey(draft) && fresh?.getState().drafts?.some(each => draftKey(each) === key);
      if (fresh?.open(target, draft) && (waits || refused)) say(waits ? t("Send or discard this comment first. Your other draft is kept.") : [t("That version is gone. Your comment is about the whole artifact now."), draft.attachments?.length && t("Add its pictures again.")].filter(Boolean).join(" "));
      collect();
      return true;
    }
    try {
      const row = await need(threadOf(threadId));
      if (!isHere()) return true;
      show(row);
      aim();
      if (!isUploading(discussion.composer)) discussion.composer?.open(targetOf(row, draft));
    } catch (cause) {
      if (cause === ended || !isHere()) return true;
      if (isForbidden(cause)) refuse();
      else say(statusOf(cause) === 404 ? `${t("This discussion is no longer available with your current access.")} ${t("Your draft is preserved.")}` : whyNot(cause));
      return statusOf(cause) !== 404;
    }
    return true;
  }

  /** Opens what a pin on the page stands for: its thread, which the lists may not have, or the field with the draft. */
  async function openPin(pin: Pin) {
    const { id, draft } = tapped = pin, sight = looking, isHere = () => looking === sight && tapped === pin;
    hush();
    if (draft) {
      const target = discussion.fresh?.getState().target;
      if (chosen()) choose(listNow()!, null);
      // It may be in the field already, with what was typed since.
      if (target?.kind !== "create" || draftKey(target) !== draftKey(draft)) await resume(draft);
      return;
    }
    try {
      const row = await need(threadOf(id));
      if (!isHere()) return;
      if (discussion.goal) set({ ...discussion, goal: undefined });
      show(row);
      aim();
    } catch (cause) {
      if (cause === ended || !isHere()) return;
      if (isForbidden(cause)) refuse();
      else say(whyNot(cause));
    }
  }

  /** The person goes on in the newest version, which takes what is about the whole artifact into its field by itself. `open` says why it does not open. */
  async function moveOn(open: () => Promise<object | undefined>) {
    hush();
    if (isUploading(discussion.fresh)) return;
    if (discussion.fresh?.store() === false) return say(t("Could not save the change."));
    whole();
    if (await open()) say(t("Couldn’t open that version"));
  }

  /** Its field would lose a picture that is on its way. */
  function isUploading(composer?: Composer) {
    const isIt = Boolean(composer && (composer.getState().uploading || waits.has(composer)));
    if (isIt) say(t("Wait until the pictures are uploaded."));
    return isIt;
  }

  /** Throws away something that waits. */
  function discard(draft: Draft) {
    const { threadId } = draft, composer = composers.get(threadId), { target, sending } = composer?.getState() ?? {}, drafts = shelf();
    if (sending || isUploading(composer)) return;
    try {
      if (composer?.store() === false) throw new Error("No space");
      drafts.write(drafts.read().filter(each => draftKey(each) !== draftKey(draft)));
    } catch { return say(t("Could not save the change.")); }
    forgetPictures(new Set([draft, draft.sent].flatMap(each => each?.attachments?.map(({ id }) => id) ?? [])));
    // It has read the drafts before, and would write this one back.
    if (composer) halt(composer);
    composers.delete(threadId);
    if (composer && composer === discussion.fresh) {
      if (target?.kind === "create" && target.scope.versionId === about.scope.versionId) place = target.anchor;
      set({ ...discussion, fresh: undefined });
    }
    aim();
  }

  const visit = {
    store(threadId?: string) { composers.get(threadId)?.store(); },
    /** If a request is not among the drafts any more, the field begins anew with what is there: nothing, or a text that did not go out. */
    hear(from: Composer, threadId?: string) {
      const composer = composers.get(threadId), { sending, drafts } = composer?.getState() ?? {};
      if (!composer || composer === from || sending || !composer.store()) return;
      const kept = shelf().read();
      if (drafts?.every(({ requestId }) => !requestId || kept.some(each => each.requestId === requestId))) return;
      halt(composer);
      composers.delete(threadId);
      if (!threadId) set({ ...discussion, fresh: undefined });
      aim();
    },
  };

  /** The person writes in the thread that is open, or else a new comment. That one is left alone while they only look at the comment that they came for. */
  function aim() {
    const thread = chosen();
    if (!thread) {
      if (!looking || discussion.goal) return;
      begin();
      return collect();
    }
    const { id } = thread.thread, composer = composers.get(id) ?? write(id), { target, sending, drafts } = composer.getState();
    if (composer !== discussion.composer) set({ ...discussion, composer });
    // What was written before can be copied also where the person may not answer any more.
    if (sending || target || !thread.permissions.canReply && !drafts?.length) return;
    // The server had the reply already, and what was changed after that is a new wording of it. The reply itself may not have been loaded yet.
    composer.open(targetOf(thread, drafts?.find(({ kind }) => kind === "edit")));
  }

  /** The person changes a comment of theirs in the open thread. What they had begun there waits, and comes back after it. */
  function edit(message: CommentMessage) {
    const thread = chosen();
    if (thread && !isUploading(discussion.composer)) discussion.composer?.open({ kind: "edit", thread, message });
  }

  /** The list that the person is in. It does one change after the other. */
  const listNow = () => discussion.resolved?.getState().selected ? discussion.resolved : discussion.open;

  /** Sends what has waited for its pictures, also after the person has gone elsewhere under this artifact. If one has failed, it stays where it was written. */
  function goOn() {
    for (const composer of waits) {
      const { uploads, uploading } = composer.getState(), hasFailed = uploads.some(({ problem }) => problem);
      if (!hasFailed && (uploading || listNow()?.getState().busy)) continue;
      waits.delete(composer);
      set({ ...discussion });
      if (!hasFailed) void send(composer);
      else tellUnsent(composer);
    }
  }

  /** The thread that this is written in. A new comment has none. */
  const threadBy = (composer: Composer) => [...composers].find(([, each]) => each === composer)?.[0];

  /** Says that it did not go out, unless its field is on the screen and says so. */
  function tellUnsent(composer: Composer, id = threadBy(composer), edits = id && composer.getState().target?.kind === "edit") {
    if (chosen()?.thread.id !== id) say(edits ? t("Your change was not saved. It is still in its thread.") : id ? t("Your reply was not sent. It is still in its thread.") : t("Your comment was not sent. It is still below the list."));
  }

  /** Sends what the person wrote in a thread, and then shows that thread to its end. A new comment appears in the list. */
  async function send(composer: Composer): Promise<void> {
    const list = listNow(), sight = looking;
    if (!list || list.getState().busy) return;
    const { target, text, uploads, uploading } = composer.getState();
    if (uploads.some(({ problem }) => problem) || lacks(composer)) return;
    if (uploading) {
      waits.add(composer);
      return set({ ...discussion, unsent: tried(composer), said: undefined });
    }
    const id = threadBy(composer), isHere = () => discussion.canRead && looking === sight;
    const edits = id && target?.kind === "edit";
    // Nothing is new in it, and the server has nothing else as far as the app knows. Otherwise the server decides.
    if (edits && !unsure.has(target.message.id) && chosen()?.messages.items.find(each => each.id === target.message.id)?.revision === target.message.revision && target.message.content.state === "visible" && wordingOf(target.message.content, target.message.attachments) === wordingOf(text, text.images)) return decide(composer, false);
    let failed = false;
    set({ ...discussion, unsent: tried(composer), said: undefined });
    await list.occupy(async () => {
      try {
        await composer.send();
        if (edits) unsure.delete(target.message.id);
        if (isKept(composer)) set({ ...discussion, sent: taken });
      } catch (cause) {
        failed = true;
        // Its field says so, also if the comments were closed meanwhile.
        if (isKept(composer)) set({ ...discussion, unsent: tried(composer, { text: composer.getState().text, cause }) });
        // The field shows which one it is.
        if (isPictureLost(cause)) {
          release(text.images);
          for (const { id } of text.images) void addressOf(id, new AbortController().signal).catch(() => {});
        }
        if (!isHere()) return;
        tellUnsent(composer, id, edits);
        // The rights, or the thread itself, are others now.
        if (!isRefused(cause)) return;
      } finally {
        visits.forEach(({ hear }) => hear(composer, id));
        if (isHere()) collect();
      }
      await list.refresh();
      if (isHere() && !failed && list.getState().problem) say(edits ? t("Your change was saved. It appears when the comments load again.") : id ? t("Your reply was sent. It appears when the comments load again.") : t("Your comment was sent. It appears when the comments load again."));
    });
    const rest = () => { const now = list.getState().selected; return isHere() && !failed && now && now.thread.id === id && now.messages.nextCursor && !now.messages.items.some(each => each.id === discussion.sent); };
    while (rest() && await list.loadReplies());
  }

  /** It was changed somewhere else after this wording of it was begun: which of the two stays? */
  async function decide(composer: Composer, mine: boolean): Promise<void> {
    waits.delete(composer);
    if (mine) {
      composer.acceptConflict();
      return send(composer);
    }
    const { target } = composer.getState();
    // What the person writes in place of an erased text is about the same place.
    if (target?.kind === "create" && target.scope.versionId === versionId) place = target.anchor;
    composer.discard();
    set({ ...discussion, unsent: tried(composer) });
    aim();
  }

  /** Whether this new comment can be about another place: it is not on its way, and the server cannot have it already. */
  function moves(composer: Composer) {
    const { target, sending, uploading, conflict, drafts } = composer.getState();
    return !sending && !uploading && !waits.has(composer) && !conflict && (!target || target.kind === "create" && !drafts?.some(each => each.requestId && draftKey(each) === draftKey(target)));
  }

  /** The place that a new comment is about, unless that is the whole artifact. `file`: it is not in the file that the artifact opens with.
      `leave`: it is about the whole artifact after all. Not for one that the server may have already. */
  function spot(composer: Composer): { anchor: CommentAnchor; file?: string; leave?: () => void } | undefined {
    const { target } = composer.getState();
    if (target?.kind !== "create") return;
    const file = target.anchor.filePath === about.anchor?.filePath ? undefined : target.anchor.filePath;
    if (target.anchor.kind === "document" && !file) return;
    const { scope, anchor } = about;
    return { anchor: target.anchor, file, ...anchor && moves(composer) && { leave() { if (composer.reposition()) composer.open({ kind: "create", scope, anchor }); } } };
  }

  /** What the person writes as a new comment is about the whole artifact. */
  function whole() { if (discussion.fresh) spot(discussion.fresh)?.leave?.(); }

  /** A place counts until the comments are closed, unless something was written about it. */
  function forget() {
    place = undefined;
    const { fresh } = discussion, { target, text, uploads } = fresh?.getState() ?? {};
    if (target?.kind === "create" && target.anchor !== about.anchor && !text!.body.trim() && !text!.images.length && !uploads!.length) fresh!.leave();
  }

  /** Shows a short message. */
  function say(text: string, action?: NonNullable<Discussion["said"]>["action"]) {
    set({ ...discussion, said: { key: (discussion.said?.key ?? 0) + 1, text, action } });
  }

  /** What was said is over. */
  function hush() { if (discussion.said) set({ ...discussion, said: undefined }); }

  /** Says how it ended, but not over another thread, nor after the comments were closed. */
  function teller(row: CommentThreadDetail): typeof say {
    const sight = looking;
    return (...what) => {
      const on = chosen();
      if (discussion.canRead && looking === sight && (!on || on.thread.id === row.thread.id)) say(...what);
    };
  }

  /** Deletes a comment. Its place in the thread stays. */
  async function remove(list: DiscussionFeed, row: CommentThreadDetail, message: CommentMessage): Promise<boolean> {
    hush();
    if (list.getState().busy) return false;
    const tell = teller(row), done = await list.remove(row, message), { problem } = list.getState();
    if (!done) {
      list.clearProblem();
      const isChanged = statusOf(problem?.cause) === 409, again = isChanged || isRefused(problem?.cause) ? undefined : { label: t("Try again"), onPress: () => void remove(list, row, message) };
      if (problem) tell(isChanged ? t("Somebody changed this comment. Try again.") : whyNot(problem.cause), again);
      return false;
    }
    const { composer } = discussion, { target, text } = composer?.getState() ?? {};
    // What was typed meanwhile stays, to be copied.
    if (target?.kind === "edit" && target.message.id === message.id && target.message.content.state === "visible" && wordingOf(target.message.content, target.message.attachments) === wordingOf(text!, text!.images)) void decide(composer!, false);
    return true;
  }

  /** Adds the person's emoji to a comment, or takes it back. It is there at once, and goes again if the server does not take it. */
  async function react(list: DiscussionFeed, row: CommentThreadDetail, message: CommentMessage, emoji: string): Promise<void> {
    hush();
    if (list.getState().busy) return;
    const reacted = !message.reactions?.some(each => each.emoji === emoji && each.reacted), tell = teller(row);
    set({ ...discussion, reacting: { message: message.id, emoji, reacted } });
    const done = await list.react(row, message, emoji, reacted), { problem } = list.getState();
    set({ ...discussion, reacting: undefined });
    if (done) return;
    list.clearProblem();
    const status = statusOf(problem?.cause);
    if (problem) tell(status === 409 ? t("This comment can’t take another reaction from you.") : status === 404 ? t("This comment is gone.") : whyNot(problem.cause));
  }

  /** Resolves a thread of a list, which closes it, or opens it again. */
  async function end(list: DiscussionFeed, row: CommentThreadDetail, resolved: boolean): Promise<void> {
    hush();
    if (list.getState().busy) return;
    const tell = teller(row), done = await list.setEnded(row, resolved), { problem, selected } = list.getState();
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
      // Whoever has only the link may not ask for the rest.
      const { siteId, filePath, ...who } = link ? { siteId: link.site, filePath: link.file } : await need(server.who(versionId));
      const scope: CommentScope = { siteId, versionId, entry: link ? { kind: "share", shareId: link.id } : { kind: "main" } };
      const access = await need(server.access(scope)), { userId } = access;
      if (!access.canRead || !userId || "userId" in who && who.userId !== userId) return false;
      about = { scope, userId, ...(filePath && { anchor: { kind: "document", schemaVersion: 1, filePath } }) };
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

  /** A no says nothing about the rest of the comments: an older server refuses only this. */
  const pins = createOverview(() => need(server.overview(about.scope)), clock);

  // Its poll waits longer after every failure, also of `enter`.
  const unread = createUnread({
    read: () => progress(() => server.unread(about.scope)),
    mark: read => progress(() => server.markRead(about.scope, about.userId, read)),
  }, clock, null);

  return {
    link,
    version: versionId,
    now: () => discussion,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** `getState().messages` are the unread ones, and `see` takes those that were on the screen. */
    unread,
    /** A shortcut can open a second reader over this one. Retain the draft but stop polling. */
    focus(on: boolean) {
      if (on === focused) return;
      focused = on;
      if (visits.has(visit)) ask(focused && clock.visible() && discussion.canRead !== false);
    },
    /** The artifact is mounted until the function that this gives is called. */
    start() {
      const stop = new AbortController();
      server = connect(stop.signal);
      ask(focused);
      visits.add(visit);
      // While the app is away the artifact counts as left. The lists keep their rows.
      const remove = onActivity(() => {
        // The system can end the app any time from now on.
        if (!clock.visible()) for (const composer of composers.values()) composer.store();
        ask(focused && clock.visible() && discussion.canRead !== false);
      });
      return () => {
        remove();
        visits.delete(visit);
        ask(false);
        stop.abort();
        close({});
      };
    },
    /** Asks again at once whether the person may read them. By itself that waits longer after every failure. */
    again: () => enter().then(may => { if (!may) refuse(); }, () => {}),
    /** The server has said no elsewhere. */
    refuse,
    choose,
    end,
    edit,
    remove,
    react,
    send,
    /** Whether it goes by itself when its pictures are there. */
    waits: (composer: Composer) => waits.has(composer),
    /** Not if the app has no way to choose pictures. */
    canAdd: () => Boolean(server.choose),
    add,
    lacks,
    addressOf,
    /** Whether the server does not have this picture any more. */
    isGone: (id: string) => gone.has(id),
    /** The address of one that is on its way or did not get to the server. */
    sentFrom: (upload: string) => files.get(upload)?.uri,
    resume,
    /** Where the open threads are. It is asked only while somebody watches, once the person may read. */
    pins: { ...pins, watch() { pins.poll.watched(true); const stop = pins.poll.start(); return () => { stop(); pins.poll.watched(false); }; } },
    /** The new comments that the person has begun at a place in this version, and has not sent. */
    placed: () => shelf().read().filter((each): each is PlacedDraft => each.kind === "create" && each.scope.versionId === about.scope.versionId && each.anchor !== undefined && each.anchor.kind !== "document" && hasContent(each) && !discussion.fresh?.getState().sending),
    /** The person has tapped a pin. The comments are open, or open next. */
    openPin(pin: Pin) { if (looking) void openPin(pin); else goTo = pin; },
    discard,
    decide,
    spot,
    hush,
    moves,
    /** What a new comment is about, as the artifact's page or the person has named it. False if none can be written now. `along`: what the person has begun
        to write as a new comment is about this place then. */
    place(anchor: CommentAnchor, along = false) {
      const { canRead, fresh } = discussion;
      if (canRead === false || fresh && (fresh.getState().sending || fresh.getState().uploading || waits.has(fresh)) || along && fresh && !(moves(fresh) && fresh.reposition())) return false;
      place = anchor;
      if (discussion.canRead) begin();
      return true;
    },
    whole,
    moveOn,
    people(scope: CommentScope, word: string) {
      const sight = looking;
      return server.people(scope, word).catch(refused(isSignedOut, () => Boolean(sight) && looking === sight));
    },
    picture: (id: string, signal: AbortSignal) => server.picture(id, signal),
    seek,
    /** The person opens or closes the comments. `goal`: they came for this comment. */
    look(on: boolean, goal?: { thread: string; message?: string }) {
      if (!on && looking) forget();
      looking = on ? {} : undefined;
      unread.poll.watched(on);
      const { open, resolved, composer } = discussion, row = chosen(), list = resolved?.getState().selected ? resolved : open;
      if (!on) for (const each of [open, resolved]) if (each) choose(each, null);
      set(on ? { ...discussion, goal, last: undefined } : { ...discussion, goal: undefined, withResolved: false, said: undefined, ...row && list && { last: { list, row, composer } } });
      void seek();
      if (!on) return;
      drawAnew(discussion.open);
      if (goTo) void openPin(goTo);
      goTo = undefined;
    },
    showResolved(on: boolean) {
      set({ ...discussion, withResolved: on });
      if (on) drawAnew(discussion.resolved);
    },
  };
}

/** Whether the link still lets the person in, in whatever version it shows now. Only the server's own no ends it. */
export const goesOn = (server: CommentServer, { id, site: siteId }: ShareLink, versionId: string) =>
  server.access({ siteId, versionId, entry: { kind: "share", shareId: id } }).then(({ canRead }) => canRead, cause => !isRefused(cause));

/** The comments of the artifact on the screen, or of that link to it, for as long as it is there. `versionId` is the version that the person sees, if they see one. */
export function useComments(library: Library, slug: string, versionId = "", link?: ShareLink) {
  const { commentServer } = useData();
  const comments = useMemo(() => createComments(signal => commentServer(library, slug, signal), versionId, undefined, link), [commentServer, library, slug, versionId, link]);
  const focused = useIsFocused();
  useEffect(() => comments.focus(focused), [comments, focused]);
  useEffect(() => versionId ? comments.start() : undefined, [comments, versionId]);
  return comments;
}

/** How many of them are unread, and nothing while the server does not let the person read them. */
export function useUnread({ subscribe, now, unread }: ReturnType<typeof createComments>) {
  const { canRead } = useSyncExternalStore(subscribe, now), { messages, hasMore } = useSyncExternalStore(unread.subscribe, unread.getState);
  return canRead ? { count: messages.length, text: `${messages.length}${hasMore ? "+" : ""}` } : undefined;
}
