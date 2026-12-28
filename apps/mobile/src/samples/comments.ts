import type { CommentAnchor, CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import type { CommentServer } from "@/data";
import type { Picture } from "@/pictures";

const [minute, hour, day] = [60_000, 3_600_000, 86_400_000];
const me = "alex", scope = { siteId: "report", versionId: "v4", entry: { kind: "main" } } as const;

type Said = [author: string, age: number, text: string];
type Liked = [emoji: string, count: number, reacted?: true];
interface Sample { id: string; also?: Partial<CommentMessage>; spot?: string; unread?: true; resolved?: [by: string, age: number]; said: Said[]; /** What comes only on demand. */ rest?: Said[]; /** On the first comment. */ liked?: Liked[] }
/** Those of the prototype's report. */
const samples: Sample[] = [
  { id: "vienna", spot: "Central Europe", unread: true, said: [["Sam Okafor", 25 * minute, "@Alex does this include the Vienna office?"]] },
  { id: "split", spot: "Net revenue closed at $4.82M", unread: true, said: [
    ["Priya Nair", 2 * hour, "Can we split expansion from new business here? The board will ask which one moved."],
    ["You", hour, "Yes. I will put both numbers in this line."],
    ["Priya Nair", 40 * minute, "@Alex thanks. Rounded to one decimal is enough."],
  ], liked: [["👍", 2], ["👀", 1, true]] },
  { id: "board", said: [["Jonas Weber", day, "Can this go to the board on Friday? If so, let’s settle the open numbers first."]] },
  { id: "cycle", spot: "41 days", said: [["Mei Tanaka", day + hour, "The approval step alone is nine of these days."], ["Jonas Weber", day + minute, "I can show that as its own bar."]] },
  { id: "title", spot: "Monthly revenue, thousand dollars", resolved: ["You", 2 * day], said: [["Lena Fischer", 3 * day, "Say the currency in the title, not on every bar."], ["You", 2 * day, "Done in version 3."]] },
  { id: "plan", spot: "9% above plan", resolved: ["Priya Nair", 5 * day], said: [["Priya Nair", 6 * day, "Which plan is this, the one from March?"], ["You", 5 * day, "Yes, the approved one from March."]] },
];

const image = { mimeType: "image/png", byteSize: 400, width: 640, height: 400 } as const;
/** A few bars. */
const chart = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUAAAADIAgMAAADkatA4AAAADFBMVEX///+Z4tgPdm6co6+sFK5bAAAAgUlEQVR42u3aMQ6AIBBFQY5o4/2svaSS0JAYDQTQEOcVv5xqyw1BkiRJkiQNao9tQOAHYI4AW8B8gUDgLOAaW4AdwLRA4JtgfszAFvC6QOBo8O6YgbXg8wKBI8CSYwaWgOULBPYFaykgEAgEAoFAIBAIBAKBQCBwEvDolmdWSfpzJ6lbAX0ND1h8AAAAAElFTkSuQmCC";

const sentence = "The totals in this table and the ones on the first page are not the same, and I cannot tell which of them the board has seen. ";
/** Not in the prototype: what is longer than its place, and what a comment can be besides a text. */
const long: Sample[] = [
  { id: "long", spot: "Revenue by region, by product and by the month in which the work was delivered to the customer", unread: true, said: [["Maximiliane-Charlotte von Hohenberg-Wittelsbach", minute, sentence.repeat(8)], ["You", minute, "The rule is in [the handbook](https://handbook.example.test/totals), and `total(q3)` follows it."],
    ["Sam Okafor", minute, "Is it https://handbook.example.test/totals or https://hаndbook.example.test/totals? The second one has another а in it."]], rest: [["Priya Nair", minute, "The first one."]] },
  { id: "word", said: [["Sam Okafor", hour, "https://team.example.test/" + "revenue-by-region-".repeat(12)]] },
  { id: "marks", said: [["Priya Nair", 40 * day, "@Alex see [the plan](https://team.example.test/plan) and run `total(q3)` again."]] },
  { id: "picture", spot: "41 days", said: [["Mei Tanaka", day, ""]], also: { attachments: [{ ...image, id: "chart", name: "chart.png" }, { ...image, id: "gone", name: "photo.png" }] } },
  { id: "deleted", said: [["Jonas Weber", 2 * day, ""], ["Mei Tanaka", day, "I still agree with this."]], also: { content: { state: "deleted", deletedAt: 1, deletedBy: "jonas-weber" } } },
  { id: "own", said: [["You", 3 * day, "I have asked for the numbers of May."]], also: { authorDisplayName: "Alexandra-Magdalena Morgan-Featherstonehaugh" } },
];

const idOf = (name: string) => name === "You" ? me : name.toLowerCase().replace(" ", "-");
const nameOf = (name: string) => name === "You" ? "Alex Morgan" : name;

const messages = (id: string, said: Said[], first = 0) => said.map(([author, age, body], at): CommentMessage => ({
  id: `${id}-${first + at}`, threadId: id, isRoot: first + at === 0, revision: 1, createdAt: Date.now() - age, editedAt: null, authorUserId: idOf(author), authorDisplayName: nameOf(author),
  content: { state: "visible", body, format: "lightweight", mentions: body.startsWith("@Alex") ? [{ userId: me, label: "Alex", start: 0, end: 5 }] : [] },
}));

function thread({ id, spot, resolved, said, also, rest, liked = [] }: Sample): CommentThreadDetail {
  const now = Date.now(), createdAt = now - said[0]![1], base = { schemaVersion: 1, filePath: "index.html" } as const;
  const anchor: CommentAnchor = spot ? { ...base, kind: "html", selector: "p", quote: { exact: spot }, viewport: { width: 390, height: 844 } } : { ...base, kind: "document" };
  const items = messages(id, said).map((message, at) => at ? message : { ...message, reactions: liked.map(([emoji, count, reacted = false]) => ({ emoji, count, reacted })), ...also });
  return {
    space: { ...scope, id: "main", createdAt },
    thread: {
      id, revision: 1, createdAt, spaceId: "main", createdBy: idOf(said[0]![0]), updatedAt: items.at(-1)!.createdAt, anchor,
      context: { schemaVersion: 1, excerpt: spot ?? null, originalFilePath: null, rendition: null, assetIds: [] },
      resolution: resolved ? { status: "resolved", resolvedBy: idOf(resolved[0]), resolvedByDisplayName: nameOf(resolved[0]), resolvedAt: now - resolved[1] } : { status: "open" },
    },
    messages: { items, nextCursor: rest ? id : null }, permissions: { canReply: true, canResolve: true, canReopen: true, messages: {} },
  };
}

/** Everybody may change what is theirs. */
function granted(row: CommentThreadDetail): CommentThreadDetail {
  const own = row.messages.items.filter(({ authorUserId, content }) => authorUserId === me && content.state === "visible");
  row.permissions.messages = Object.fromEntries(own.map(({ id }) => [id, { canEdit: true, canDelete: true }]));
  return row;
}

/** One that the person has chosen. */
export const samplePicture = () => ({ name: "photo.png", size: 400, type: "image/png", uri: chart, drop() {} }) as Picture;

/** Answers from memory: with the comments of the prototype, with none or with long ones. */
export function sampleComments(which: "report" | "none" | "long" = "report"): CommentServer {
  const those = { report: samples, none: [], long }[which], threads = those.map(thread), read = new Set<string>();
  const fresh = those.filter(({ unread }) => unread).map(({ id, said }) => ({ id: `${id}-${said.length - 1}`, threadId: id, createdAt: Date.now() - said.at(-1)![1] }));
  const left = () => ({ initialized: true, since: Date.now() - day, snapshotAt: Date.now(), hasMore: false, messages: fresh.filter(({ id }) => !read.has(id)) });
  const all = (status?: string) => threads.filter(each => !status || each.thread.resolution.status === status);
  /** The app may still hold the old one, and a server never changes that. */
  const replace = (messages: { items: CommentMessage[] }, next: CommentMessage) => { messages.items = messages.items.map(each => each.id === next.id ? next : each); return next; };
  let drafts: Draft[] = [], likes = { count: 3, liked: false };
  return {
    who: async () => ({ siteId: scope.siteId, userId: me, filePath: "index.html" }),
    access: async () => ({
      canRead: true, canCreate: true, canReply: true, canAggregate: false, canManageSettings: false, canModerate: false, canResolveAny: true,
      userId: me, isAuthenticated: true, needsLogin: false, canReadVersions: true,
    }),
    list: async ({ query }) => ({ items: all(query.status).map(granted), nextCursor: null, total: all(query.status).length, counts: { open: all("open").length, resolved: all("resolved").length } }),
    overview: async () => ({ counts: { open: all("open").length, resolved: all("resolved").length }, items: all("open").map(({ thread: { id, anchor }, space: { versionId }, messages: { items } }) => ({ id, versionId, anchor, root: items[0]!, replies: items.length - 1, answered: false, canAssociateResult: false })) }),
    thread: async id => granted(threads.find(each => each.thread.id === id)!),
    async replies(id) {
      const { said, rest = [] } = those.find(each => each.id === id)!;
      return { items: messages(id, rest, said.length), nextCursor: null, permissions: {} };
    },
    async setStatus({ thread: { id } }, status) {
      const at = threads.findIndex(each => each.thread.id === id), before = threads[at]!;
      const resolution = status === "open" ? { status } : { status, resolvedBy: me, resolvedByDisplayName: nameOf("You"), resolvedAt: Date.now() };
      threads[at] = { ...before, thread: { ...before.thread, revision: before.thread.revision + 1, resolution } };
      return threads[at].thread;
    },
    async create(_target, { body, format, mentions, images }) {
      const begun = thread({ id: `new-${threads.length}`, said: [["You", 0, body]], also: { content: { state: "visible", body, format, mentions }, attachments: images } });
      threads.unshift(begun);
      return begun;
    },
    async send({ kind, thread: { thread: { id } }, ...edit }, { body, format, mentions, images }) {
      const { messages } = threads.find(each => each.thread.id === id)!, content = { state: "visible", body, format, mentions } as const;
      const old = kind === "edit" && "message" in edit ? messages.items.find(each => each.id === edit.message.id) : undefined;
      if (old) return replace(messages, { ...old, content, attachments: images, revision: old.revision + 1, editedAt: Date.now() });
      const [message] = [{ ...messages.items[0]!, id: `${id}-${messages.items.length}`, isRoot: false, createdAt: Date.now(), authorUserId: me, authorDisplayName: nameOf("You"), attachments: images, reactions: undefined, content }];
      messages.items = [...messages.items, message];
      return message;
    },
    async remove({ thread: { id } }, message) {
      const { messages } = threads.find(each => each.thread.id === id)!, old = messages.items.find(each => each.id === message.id)!;
      replace(messages, { ...old, content: { state: "deleted", deletedAt: Date.now(), deletedBy: me }, revision: old.revision + 1, attachments: [] });
    },
    async react(id, messageId, emoji, reacted) {
      const { messages } = threads.find(each => each.thread.id === id)!, old = messages.items.find(each => each.id === messageId)!, { reactions = [] } = old, there = reactions.find(each => each.emoji === emoji);
      const next = there ? reactions.map(each => each === there ? { emoji, count: each.count + (reacted ? 1 : -1), reacted } : each).filter(({ count }) => count > 0) : [...reactions, { emoji, count: 1, reacted }];
      replace(messages, { ...old, reactions: next });
      return next;
    },
    likes: { read: async () => likes, save: async liked => likes = { count: likes.count + Number(liked) - Number(likes.liked), liked } },
    people: async (_scope, word) => ["Jonas Weber", "Johanna Lind", "Priya Nair", "Sam Okafor", "Mei Tanaka", "Lena Fischer"]
      .filter(label => label.toLowerCase().includes(word.toLowerCase())).map(label => ({ userId: idOf(label), label })),
    upload: async (_scope, { name, size }) => ({ image: { id: `sample-${name}`, name, mimeType: "image/png", byteSize: size, width: 1200, height: 800 }, resized: false }),
    forget: async () => {},
    drafts: () => ({ read: () => drafts, write(next) { drafts = next; } }),
    unread: async () => left(),
    async markRead(_scope, _userId, { messageIds = [] }) {
      messageIds.forEach(id => read.add(id));
      return left();
    },
    picture: async id => {
      if (id === "gone") throw Object.assign(new Error("Image not found"), { status: 404 });
      return chart;
    },
    choose: async () => [samplePicture()],
  };
}

/** A comment that waited until the server had deleted its picture. */
export const lostPicture: Draft = { kind: "create", scope, anchor: { schemaVersion: 1, filePath: "index.html", kind: "document" }, requestId: null, updatedAt: Date.now(), body: "Here is the old table.", attachments: [{ ...image, id: "gone", name: "photo.png" }] };

/** The report's comments, and what this person has begun to write there: a new comment, two texts in one thread, one in a resolved thread and one whose thread is gone. */
export function begunComments(): CommentServer {
  const sample = sampleComments(), base = { scope, requestId: null, updatedAt: Date.now() };
  sample.drafts(me, scope.siteId).write([
    { ...base, kind: "create", anchor: { schemaVersion: 1, filePath: "index.html", kind: "html", selector: "p", quote: { exact: "Net revenue closed at $4.82M" }, viewport: { width: 390, height: 844 } }, body: "Is this before or after refunds?" },
    { ...base, kind: "reply", threadId: "split", body: "Good, I’ll round it. The chart is yours." },
    { ...base, kind: "edit", threadId: "split", messageId: "split-1", revision: 1, body: "Yes. Both numbers are in this line now, and the difference to the plan is below it." },
    { ...base, kind: "reply", threadId: "title", body: "The currency is missing again in version 4." },
    { ...base, kind: "reply", threadId: "gone", body: "The numbers for May came in today. I have put them in the table, and the total is now the same as on the first page.\n\nCan you look at the two that are marked?" },
  ].map((draft, at) => ({ ...draft, updatedAt: base.updatedAt - at }) as Draft));
  return { ...sample, thread: async id => { if (id === "gone") throw Object.assign(new Error("Comment not found"), { status: 404 }); return sample.thread(id); } };
}
