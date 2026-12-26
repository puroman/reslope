import type { CommentAnchor, CommentMessage, CommentOverview, CommentOverviewItem, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { draftId, type Draft } from "./drafts";
import { isRefused, type FeedClock } from "./feed";
import { DRAFT_PLACE } from "./pins";
import { createPoll, followed } from "./poll";

/** What a pin tells about its comment. The list may not have loaded that comment yet. */
export interface Pin {
  id: string; anchor: CommentAnchor;
  /** The version it was written on, and that version's number when it is known. */
  versionId: string; version?: number;
  root?: Pick<CommentMessage, "authorUserId" | "authorDisplayName" | "authorAvatarUrl" | "createdAt" | "content">;
  /** How many replies there are. `more`: at least that many. */
  replies: number; more: boolean;
  resolved: boolean; answered: boolean; canAssociateResult: boolean;
  /** Text of the reader that was not sent. */
  draft?: Draft;
}

export const pinOf = ({ thread: { id, anchor, resolution, resultVersionId }, space, originalVersion, messages, permissions }: CommentThreadDetail): Pin => ({
  id, anchor, versionId: space.versionId, version: originalVersion?.number, root: messages.items[0],
  replies: Math.max(0, (messages.total ?? messages.items.length) - 1), more: messages.total === undefined && messages.nextCursor !== null,
  resolved: resolution.status === "resolved", answered: Boolean(resultVersionId), canAssociateResult: Boolean(permissions.canAssociateResult),
});
const pinOfItem = ({ versionNumber, ...item }: CommentOverviewItem): Pin => ({ ...item, version: versionNumber, more: false, resolved: false });
export type PlacedDraft = Draft & { anchor: CommentAnchor };
export const draftPin = (draft: PlacedDraft): Pin => ({
  id: `${DRAFT_PLACE}:${draftId(draft)}`, anchor: draft.anchor, versionId: draft.scope.versionId, replies: 0, more: false,
  resolved: false, answered: false, canAssociateResult: false, draft,
});

/** The loaded rows first, because they are the most recent, then every other open comment. `ended`: resolved or deleted since the overview was read. */
export function allPins(rows: CommentThreadDetail[], overview: CommentOverview | null, ended: ReadonlySet<string>): Pin[] {
  const known = new Set(rows.map(({ thread }) => thread.id));
  return [...rows.map(pinOf), ...(overview?.items ?? []).filter(({ id }) => !known.has(id) && !ended.has(id)).map(pinOfItem)];
}

/** Where all open comments are, and how many there are, whatever the list is filtered by. */
export function createOverview(read: () => Promise<CommentOverview>, clock: FeedClock) {
  const state = followed<CommentOverview | null>(null);
  return { ...state, poll: createPoll({ clock, every: { open: 20_000, closed: 60_000 }, ask: read, take: state.set,
    failed(cause) { if (isRefused(cause)) state.set(null); } }) };
}

/** What is drawn on the page: unsent texts, the open comment when no list knows it, and the rest. */
export const drawnPins = (pins: readonly Pin[], open: CommentThreadDetail | null, drafts: readonly PlacedDraft[]): Pin[] =>
  [...drafts.map(draftPin), ...open && !pins.some(({ id }) => id === open.thread.id) ? [pinOf(open)] : [], ...pins];

/** The pins of comments that the list does not show. */
export const leftOut = (pins: readonly Pin[], listed: readonly CommentThreadDetail[]) =>
  new Set(pins.filter(({ id }) => !listed.some(({ thread }) => thread.id === id)).map(({ id }) => id));
