import { COMMENT_LIMITS } from "@reslope/contracts/discussions/contracts";
import type { CommentAnchor, CommentAttachment, CommentMessage, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { moveMentions, normalizedMentions, rebaseMentions, type CommentMention } from "@reslope/contracts/discussions/mention-types";
import { createDraftShelf, draftKey, hasContent, type Draft, type DraftStore } from "./drafts";
import { pickImages, type Upload } from "./images";
import { statusOf, type DiscussionSource, type FeedClock } from "./feed";

/** What the reader is writing. */
export type Target =
  | { kind: "create"; scope: CommentScope; anchor: CommentAnchor }
  | { kind: "reply"; thread: CommentThreadDetail }
  | { kind: "edit"; thread: CommentThreadDetail; message: CommentMessage };
export interface Text {
  body: string;
  format: "plain" | "lightweight";
  mentions: CommentMention[];
  images: CommentAttachment[];
}

export interface ComposerState {
  target: Target | null;
  text: Text;
  /** Images on their way or refused. The text goes without the refused ones. */
  uploads: Upload[];
  /** An image is on its way, so the text cannot be sent yet. */
  uploading: boolean;
  /** Why the last chosen images were not all taken. */
  imageRefusal: "count" | "file" | null;
  /** The images that the server made smaller. */
  resized: string[];
  sending: boolean;
  /** The comment as somebody saved it while this edit was being written. */
  conflict: CommentMessage | null;
  /** The text is safe in this browser. */
  saved: boolean;
  /** Every draft of this reader, or null before the first look. */
  drafts: Draft[] | null;
  /** The last draft may still come back. */
  restoring: boolean;
}

export interface Posted { thread: CommentThreadDetail; message: CommentMessage }

/** The server, as the composer sees it. A refused request rejects with an error that carries its HTTP status. */
export interface Outbox {
  /** Answers with the comment as it is saved, and the discussion it belongs to. */
  send(target: Target, text: Text, requestId: string): Promise<Posted>;
  latest(target: Target & { kind: "edit" }): Promise<CommentMessage | undefined>;
  upload(scope: CommentScope, file: File, progress: (percent: number) => void): { done: Promise<{ image: CommentAttachment; resized: boolean }>; cancel(): void };
  /** Deletes an uploaded image that no comment uses. */
  forget(image: CommentAttachment): void;
}
export interface ComposerTools {
  /** Absent for a guest, whose text is not kept. */
  store: DraftStore | null;
  outbox: Outbox;
  clock: Pick<FeedClock, "now" | "after">;
  newId(): string;
}

const SAVE_AFTER = 250;
const blank: Text = { body: "", format: "lightweight", mentions: [], images: [] };
const closed = { target: null, text: blank, conflict: null, saved: false, uploads: [], uploading: false, imageRefusal: null, resized: [] };

export const scopeOf = (target: Target): CommentScope => target.kind === "create" ? target.scope : target.thread.space;
const describe = (target: Target) => ({ kind: target.kind, scope: scopeOf(target),
  ...(target.kind === "create" ? { anchor: target.anchor } : { threadId: target.thread.thread.id }),
  ...(target.kind === "edit" && { messageId: target.message.id, revision: target.message.revision }) });
export const keyOf = (target: Target) => draftKey(describe(target));

function posted(target: Target): Text {
  if (target.kind !== "edit" || target.message.content.state !== "visible") return blank;
  const { body, format = "plain", mentions = [] } = target.message.content;
  return { body, format, mentions, images: target.message.attachments ?? [] };
}
/** Without their order: older servers keep another one. */
const imageIds = ({ images }: Text) => images.map(image => image.id).sort().join();
/** The text as the server stores it. */
const saved = (text: Text): Text => ({ ...text, body: text.body.trim(), mentions: normalizedMentions(text.body, text.mentions) });
const wording = (text: Text) => {
  const { body, format, mentions } = saved(text);
  return JSON.stringify([body, format, mentions.map(({ userId, start, end }) => [userId, start, end]), imageIds(text)]);
};
const same = (one: Text, other: Text) => wording(one) === wording(other);
const toDraft = ({ body, format, mentions, images }: Text) => ({ body, bodyFormat: format, attachments: images,
  mentions: mentions.filter(({ start, end, label }) => body.slice(start, end) === "@" + label) });
const fromDraft = ({ body, bodyFormat = "plain", mentions = [], attachments = [] }: NonNullable<Draft["sent"]>): Text =>
  ({ body, format: bodyFormat, mentions, images: attachments });

/** The text that was posted in the end, for each request on its way there. The reader may have left the page before that and come back, so another composer has the draft. */
const posts = new Map<string, string>();
const isPosted = (draft: Draft) => draft.requestId !== null && posts.get(draft.requestId) === wording(fromDraft(draft));

/** These answers come before the server looks for an earlier copy of a request, so they say nothing about that copy. A 403 does so on older servers. */
const UNDECIDED = [401, 403, 404, 408, 429];
/** Whether nothing was saved for certain. A lost connection or a failing server leaves that open. */
function nothingSaved(cause: unknown, repeated: boolean) {
  const status = statusOf(cause);
  return status >= 400 && status < 500 && !(repeated && UNDECIDED.includes(status));
}

/** Finds the target of a stored draft again, or null when this reader may no longer write there. */
async function revive(draft: Draft, source: Pick<DiscussionSource, "access" | "thread">, viewerId: string | null): Promise<Target | null> {
  if (draft.kind === "create") {
    const access = await source.access(draft.scope);
    return draft.anchor && access.canCreate && access.userId === viewerId ? { kind: "create", scope: draft.scope, anchor: draft.anchor } : null;
  }
  const thread = await source.thread(draft.threadId!);
  if (draft.kind === "reply") return thread.permissions.canReply ? { kind: "reply", thread } : null;
  const message = thread.messages.items.find(item => item.id === draft.messageId);
  return message && thread.permissions.messages[message.id]?.canEdit ? { kind: "edit", thread, message } : null;
}

/**
 * Holds the one text a reader is writing. Every change is put on the draft shelf at once and stored shortly after.
 * A text leaves the shelf only when the server accepted it, the reader discarded or emptied it, or an edit says
 * the same as the posted comment.
 */
export function createComposer({ store, outbox, clock, newId }: ComposerTools) {
  const listeners = new Set<() => void>();
  const shelf = createDraftShelf(store, clock.now, isPosted);
  let state: ComposerState = { ...closed, sending: false, drafts: null, restoring: true };
  /** The last request and what it said, until the server has answered it. The server may have saved it. */
  let request: { id: string; text: Text } | null = null;
  /** Text on its way to a position the reader is choosing. */
  let carried: { key: string; text: Text } | null = null;
  const uploading = new Map<string, { file: File; cancel(): void }>();
  let cancelSave = () => {};
  let restoreTurn = 0;
  let restored = false;
  /** Told when the browser refuses to store a draft. Absent while the screen is gone. */
  let refused: (() => void) | null = null;

  function update(patch: Partial<ComposerState>) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }
  const listed = () => ({ drafts: state.drafts && shelf.list() });

  function put() {
    const { target, text } = state;
    if (!target) return;
    const original = posted(target);
    const draft = { ...describe(target), ...toDraft(text), requestId: request?.id ?? null,
      ...(request && !same(request.text, text) && { sent: toDraft(request.text) }) };
    if (hasContent(draft) && !(text.body === original.body && imageIds(text) === imageIds(original))) shelf.keep(draft);
    else shelf.drop(draftKey(draft));
  }
  /** Stores the drafts now. False means that the browser refused, so they exist only on this page. */
  function save(): boolean {
    cancelSave();
    put();
    const safe = shelf.save();
    if (!safe) refused?.();
    update({ ...listed(), saved: safe && state.target !== null && shelf.find(keyOf(state.target)) !== undefined });
    return safe;
  }
  function settleRestore() { restoreTurn++; restored = true; }

  function show(target: Target, draft = shelf.find(keyOf(target))) {
    settleRestore();
    carried = null;
    request = draft?.requestId ? { id: draft.requestId, text: fromDraft(draft.sent ?? draft) } : null;
    const revision = draft?.revision;
    update({ ...listed(), conflict: null, imageRefusal: null, resized: [], saved: draft !== undefined, restoring: false,
      // An edit continues from the revision it began with, so a change made meanwhile is noticed.
      target: target.kind === "edit" && revision ? { ...target, message: { ...target.message, revision } } : target,
      text: draft ? fromDraft(draft) : posted(target) });
  }
  function cancelUploads() {
    uploading.forEach(({ cancel }) => cancel());
    uploading.clear();
  }
  function clear() {
    cancelSave();
    cancelUploads();
    request = carried = null;
    update({ ...closed, ...listed() });
  }
  function leave() {
    const safe = save();
    settleRestore();
    clear();
    update({ restoring: false });
    return safe;
  }
  function write(change: Partial<Text>) {
    if (!state.target) return;
    const text = { ...state.text, ...change };
    // An edit names the revision it changes, so it can never be saved twice. And what follows an erased text is another one.
    if (state.target.kind === "edit" || !hasContent({ body: text.body, attachments: text.images })) request = null;
    update({ text, saved: false });
    put();
    update(listed());
    cancelSave();
    cancelSave = clock.after(SAVE_AFTER, save);
  }
  function setUploads(uploads: Upload[]) { update({ uploads, uploading: uploads.some(({ problem }) => !problem) }); }
  const patchUpload = (id: string, patch: Partial<Upload>) => setUploads(state.uploads.map(upload => upload.id === id ? { ...upload, ...patch } : upload));
  function forgetUpload(id: string) {
    uploading.delete(id);
    setUploads(state.uploads.filter(upload => upload.id !== id));
  }
  async function upload(id: string, file: File) {
    if (!state.target) return;
    const { done, cancel } = outbox.upload(scopeOf(state.target), file, percent => { if (uploading.has(id)) patchUpload(id, { percent }); });
    uploading.set(id, { file, cancel });
    patchUpload(id, { percent: 0, problem: null });
    try {
      const { image, resized } = await done;
      if (!uploading.has(id)) return;
      if (resized) update({ resized: [...state.resized, image.id] });
      const { uploads, text: { images } } = state, at = uploads.findIndex(each => each.id === id), { ahead } = uploads[at];
      const next = images.findIndex(each => ahead.includes(each.id)), place = next < 0 ? images.length : next;
      setUploads(uploads.map((each, index) => index < at ? { ...each, ahead: [...each.ahead, image.id] } : each));
      write({ images: [...images.slice(0, place), image, ...images.slice(place)] });
      save();
      forgetUpload(id);
    } catch (cause) {
      const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : null;
      if (uploading.has(id)) patchUpload(id, { problem: code === "image_too_large" || code === "image_invalid" || code === "image_limit" ? code : "failed" });
    }
  }
  /**
   * Sends the text, but repeats an unanswered request first: the server answers with the comment it has, or saves it now.
   * With `replaces`, that comment still says the earlier text. `ids` gets every request that was tried.
   */
  async function deliver(target: Target, text: Text, ids: Set<string>): Promise<Posted & { replaces?: true }> {
    const repeated = request !== null, current = request ??= { id: newId(), text };
    ids.add(current.id);
    // Stored first: after a reload the same request can be repeated without posting twice.
    save();
    const unchanged = same(current.text, text);
    let done: Posted;
    try { done = await outbox.send(target, saved(current.text), current.id); }
    catch (cause) {
      const reason = typeof cause === "object" && cause !== null && "reason" in cause && cause.reason;
      if (target.kind === "edit" && statusOf(cause) === 409 && !reason) {
        const conflict = await outbox.latest(target).catch(() => undefined);
        // An edit whose answer got lost is there already.
        if (conflict && same(posted({ ...target, message: conflict }), text)) return { thread: target.thread, message: conflict };
        if (conflict && state.target === target) update({ conflict });
      }
      if (!nothingSaved(cause, repeated)) throw cause;
      if (request === current) request = null;
      if (unchanged) {
        const left = refused ? undefined : shelf.find(keyOf(target));
        if (refused) save();
        // After the page was left, only the stored text counts, which may be another one by now.
        else if (left?.requestId === current.id) { shelf.keep({ ...left, requestId: null, sent: undefined }); shelf.save(); }
        throw cause;
      }
      return deliver(target, text, ids);
    }
    // The same text again: whatever became of the comment meanwhile stays.
    if (!repeated || unchanged) return done;
    if (done.message.content.state === "deleted") { request = null; return deliver(target, text, ids); }
    return same(posted({ kind: "edit", ...done }), text) ? done : { ...done, replaces: true };
  }
  /** The comment that an unanswered request left behind gets the text, as an edit. */
  function edits({ thread, message }: Posted): Target {
    const { items } = thread.messages;
    // From its first revision: if somebody has changed the comment since, the reader decides.
    return { kind: "edit", message: { ...message, revision: 1 }, thread: { ...thread, messages: { ...thread.messages,
      items: items.some(({ id }) => id === message.id) ? items : [...items, message] } } };
  }
  function goOnAs(edit: Target, target: Target, text: Text) {
    request = null;
    shelf.drop(keyOf(target));
    shelf.keep({ ...describe(edit), ...toDraft(text), requestId: null });
    if (state.target === target) update({ target: edit });
  }
  /** Replaces the whole text and moves the mentions along with it. */
  const retype = (body: string) => ({ body, mentions: rebaseMentions(state.text.body, body, state.text.mentions) });

  return {
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },

    /**
     * Starts or continues a text. Refused while an image or the text is under way, or while the current text is not safe.
     * With `from`, the words of that draft move here. Its images belong to the version it was begun on.
     */
    open(target: Target, from?: Draft): boolean {
      if (state.uploading || state.sending || (state.target && !save())) return false;
      const moving = from ? { key: draftKey(from), text: { ...fromDraft(from), images: [] } } : carried;
      cancelUploads();
      setUploads([]);
      show(target);
      if (moving && hasContent({ body: moving.text.body, attachments: moving.text.images }) && target.kind === "create" && !shelf.find(keyOf(target))) {
        shelf.drop(moving.key);
        update({ text: moving.text });
        save();
      }
      return true;
    },
    /** Closes the text and keeps it as a draft. */
    leave,
    /** Closes the text until the reader has chosen another position for it, which the next open() names. */
    reposition(): boolean {
      const { target, text } = state;
      if (target && !save()) return false;
      clear();
      if (target?.kind === "create" && hasContent({ body: text.body, attachments: text.images })) carried = { key: keyOf(target), text };
      return true;
    },
    /** Continues in another discussion. Each one has a draft of its own, so nobody posts a text to the wrong readers. */
    moveTo(scope: CommentScope): boolean {
      if (state.target?.kind !== "create" || state.uploading || !save()) return false;
      show({ ...state.target, scope });
      return save();
    },
    save,

    type(body: string) { write(retype(body)); },
    /** Puts a person into the text and answers where the caret goes, or null when the text would get too long. */
    mention({ userId, label }: { userId: string; label: string }, from: number, to: number): number | null {
      const name = "@" + label, end = from + name.length;
      const body = `${state.text.body.slice(0, from)}${name} ${state.text.body.slice(to)}`;
      if (body.length > COMMENT_LIMITS.body) return null;
      write({ body, mentions: [...moveMentions(state.text.mentions, from, to, end + 1 - to), { userId, label, start: from, end }] });
      return end + 1;
    },
    addImages(files: File[]) {
      if (!state.target || state.sending) return;
      const { accepted, refusal } = pickImages(files, state.text.images.length + state.uploads.length);
      update({ imageRefusal: refusal });
      const added = accepted.map(file => ({ id: newId(), file }));
      setUploads([...state.uploads, ...added.map(({ id, file }) => ({ id, name: file.name, percent: 0, problem: null, ahead: [] }))]);
      added.forEach(({ id, file }) => void upload(id, file));
    },
    retryUpload(id: string) {
      const known = uploading.get(id);
      if (known) void upload(id, known.file);
    },
    cancelUpload(id: string) {
      uploading.get(id)?.cancel();
      forgetUpload(id);
    },
    removeImage(image: CommentAttachment) {
      write({ images: state.text.images.filter(({ id }) => id !== image.id) });
      save();
      if (state.target && !posted(state.target).images.some(({ id }) => id === image.id)) outbox.forget(image);
    },
    /** Keeps the reader's text and lets it replace the newer revision. */
    acceptConflict() {
      const { target, conflict } = state;
      if (target?.kind !== "edit" || !conflict) return;
      update({ target: { ...target, message: conflict }, conflict: null });
      save();
    },
    discard() {
      const { target, text } = state;
      if (!target) return;
      const kept = new Set(posted(target).images.map(image => image.id));
      text.images.filter(image => !kept.has(image.id)).forEach(outbox.forget);
      shelf.drop(keyOf(target));
      clear();
      save();
    },

    /**
     * Sends the text once and answers with the discussion that a new comment opened. Undefined means that nothing was
     * sent. The draft goes when the server accepts it, even if the reader has left the page by then.
     */
    async send(): Promise<CommentThreadDetail | null | undefined> {
      const { text } = state;
      let { target } = state;
      if (!target || state.sending || state.uploading || state.conflict || !hasContent({ body: text.body, attachments: text.images })) return undefined;
      const { kind } = target, ids = new Set<string>();
      update({ sending: true });
      try {
        let done = await deliver(target, text, ids);
        if (done.replaces) {
          const edit = edits(done), { thread } = done;
          // Another draft for that comment stays as it is, and this text stays where it was written until it is saved.
          if (shelf.find(keyOf(edit))) done = { ...await outbox.send(edit, saved(text), newId()), thread };
          else {
            goOnAs(edit, target, text);
            target = edit;
            done = { ...await deliver(edit, text, ids), thread };
          }
        }
        const { thread, message } = done;
        ids.forEach(id => posts.set(id, wording(text)));
        if (!refused) shelf.release();
        const key = keyOf(target), draft = shelf.find(key);
        // Another page of this tab may have changed the text meanwhile.
        if (draft && same(fromDraft(draft), text)) shelf.drop(key);
        if (state.target === target) clear();
        shelf.save();
        update(listed());
        return kind !== "create" ? null : { ...thread, messages: { ...thread.messages,
          items: thread.messages.items.map(item => item.id === message.id ? { ...item, ...message } : item) } };
      } finally { update({ sending: false }); }
    },

    /** Brings back the newest draft that fits this page, once. A draft that cannot be opened stays in the list. */
    async restore(fits: (draft: Draft) => boolean, source: Pick<DiscussionSource, "access" | "thread">, viewerId: string | null): Promise<Target | null> {
      update({ drafts: shelf.list() });
      if (restored) return null;
      const turn = ++restoreTurn;
      const [draft] = shelf.list().filter(fits).sort((a, b) => b.updatedAt - a.updatedAt);
      const target = draft ? await revive(draft, source, viewerId).catch(() => null) : null;
      if (turn !== restoreTurn) return null;
      if (target) { show(target, draft); save(); }
      else { restored = true; update({ restoring: false }); }
      return target;
    },

    /** Stores the drafts without telling the reader anything. False means that leaving now would lose a text or an image. */
    store() { cancelSave(); return shelf.save() && !state.uploading; },
    start(onRefused: () => void) { refused = onRefused; },
    stop() {
      cancelSave();
      cancelUploads();
      setUploads([]);
      shelf.save();
      shelf.release();
      restoreTurn++;
      refused = null;
    },
  };
}
export type Composer = ReturnType<typeof createComposer>;
