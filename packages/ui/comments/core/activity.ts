import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { isRefused, type FeedClock } from "./feed";
import type { Like } from "./likes";
import { createPoll, followed } from "./poll";

export interface Person { id?: string; name: string | null; avatar?: string | null }
/** What the timeline needs to know about a version of the artifact. */
export interface VersionStamp { id: string; number?: number; createdAt: number; actor?: Person & { own: boolean } }

/** Something that happened to the artifact. `fresh`: not seen by the reader yet, and by someone else. */
export type Activity<V> = { id: string; at: number; actor?: Person; fresh: boolean } & (
  | { kind: "Comments"; detail: CommentThreadDetail; pin: number }
  | { kind: "Likes" }
  | { kind: "Versions"; version: V; previous?: V });

export const ACTIVITY_FILTERS = ["All", "Comments", "Likes", "Versions"] as const;
export type ActivityFilter = typeof ACTIVITY_FILTERS[number];

/** Everything that happened, newest first. `versions` come newest first. */
export function timeline<V extends VersionStamp>({ rows, likes, versions, since, unread, seen }: {
  rows: CommentThreadDetail[]; likes: Like[]; versions: V[]; since: number;
  /** The discussions with unread messages, and the likes and versions seen after `since`. */
  unread: ReadonlySet<string>; seen: ReadonlySet<string>;
}): Activity<V>[] {
  const fresh = (id: string, at: number, own?: boolean) => since > 0 && at > since && !own && !seen.has(id);
  return [
    ...rows.map((detail, index): Activity<V> => {
      const { id, updatedAt } = detail.thread, last = detail.messages.items.at(-1);
      return { kind: "Comments", id, at: updatedAt, detail, pin: index + 1, fresh: unread.has(id),
        actor: last && { id: last.authorUserId, name: last.authorDisplayName ?? null, avatar: last.authorAvatarUrl } };
    }),
    ...likes.map((like): Activity<V> => ({ kind: "Likes", id: like.id, at: like.createdAt, actor: like, fresh: fresh(like.id, like.createdAt, like.own) })),
    ...versions.map((version, index): Activity<V> => ({ kind: "Versions", id: version.id, at: version.createdAt, actor: version.actor,
      version, previous: versions[index + 1], fresh: fresh(version.id, version.createdAt, version.actor?.own) })),
  ].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

/** One line of the list. Likes that follow each other share a line, and so do versions between other events. `ids`: all that share it. */
export type ActivityLine<V> = { id: string; at: number; ids: string[] } & (
  | { kind: "Comments"; detail: CommentThreadDetail; pin: number }
  | { kind: "Likes"; who: Person | undefined; others: number }
  | { kind: "Versions"; newest: V; oldest: V;
    /** The version that `newest` replaced. */
    before?: V });

export function activityLines<V extends VersionStamp>(items: Activity<V>[], filter: ActivityFilter): ActivityLine<V>[] {
  const lines: ActivityLine<V>[] = [];
  for (const item of items) {
    if (filter !== "All" && item.kind !== filter) continue;
    const { id, at } = item, ids = [id], line = lines.at(-1);
    if (item.kind === "Comments") lines.push({ kind: item.kind, id, at, ids, detail: item.detail, pin: item.pin });
    else if (item.kind === "Likes") {
      if (line?.kind === "Likes") { line.others++; line.ids.push(id); }
      else lines.push({ kind: item.kind, id, at, ids, who: item.actor, others: 0 });
    } else if (line?.kind === "Versions" && filter === "All") { line.oldest = item.version; line.ids.push(id); }
    else lines.push({ kind: item.kind, id, at, ids, newest: item.version, oldest: item.version, before: item.previous });
  }
  return lines;
}

/** The two people to show for the news: whoever came last, and the next one who looks different. */
export function newsmakers<V>(news: Activity<V>[]): Person[] {
  const [first, ...rest] = news.flatMap(({ actor }) => actor ?? []);
  const second = first && rest.find(({ name, avatar }) => name !== first.name || (avatar ?? null) !== (first.avatar ?? null));
  return [first, second].filter(person => person !== undefined);
}

/** The versions of an artifact, newest first. */
export function createVersions<V extends VersionStamp>(read: () => Promise<V[]>, clock: FeedClock) {
  const state = followed<V[]>([]);
  return { ...state, poll: createPoll({ clock, every: { open: 15_000, closed: 60_000 }, ask: read, take: state.set,
    failed(cause) { if (isRefused(cause)) state.set([]); } }) };
}
