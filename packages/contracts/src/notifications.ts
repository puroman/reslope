/** What is known about a notification even when its discussion can no longer be read. */
interface Received { id: string; createdAt: number; readAt: number | null }

/** One ready answer. */
export interface AskOption {
  id: string;
  label: string;
  /** What it means or costs. */
  detail?: string;
  /** The address of a picture that shows it. */
  picture?: string;
  /** What the one who asks would take. */
  suggested?: boolean;
}

/** A comment that asks its reader to decide. The answer is a reply in the same discussion. */
export interface Ask {
  question: string;
  /** Empty when only the person's own words will do. */
  options: AskOption[];
  /** Whoever asks has stopped until the answer is there. */
  blocking: boolean;
}

/** One of the options, or the person's own words. */
export type AskAnswer = { option: string } | { text: string };

interface Message {
  threadId: string;
  messageId: string;
  author: string | null;
  /** Written by an agent on the author's behalf. */
  agent: boolean;
  /** A mention, otherwise a reply in a followed discussion. */
  mentioned: boolean;
  /** Empty when the message is only an image. */
  excerpt: string;
  siteTitle: string;
  /** The version that was meant, and a picture of the artifact. An older server does not send it. */
  artifact?: { slug: string; versionId: string; thumbnailVersion?: string };
  versionNumber: number;
  /** Written through a share link, whose label may be missing. */
  shared: boolean;
  shareLabel: string | null;
  ask?: Ask;
  /** What this person answered. */
  answer?: AskAnswer;
}

export type NotificationItem = Received & ({ available: false } | { available: true } & Message);
export type ReadableNotification = Extract<NotificationItem, { available: true }>;

/** Newest first. The cursor is null on the last page. */
export interface NotificationPage {
  items: NotificationItem[];
  nextCursor: { time: number; id: string } | null;
}

/** `waiting` counts what this person has to answer. An older server does not say it. */
export interface NotificationBadge { hasUnread: boolean; waiting?: number }

/** A question, or a mention: somebody wants a word from this person. Everything else only tells them something. */
export const wantsAnswer = ({ ask, mentioned }: Pick<Message, "ask" | "mentioned">) => Boolean(ask) || mentioned;

/** Whoever has stopped for the answer comes first, and then who has waited longest. */
export const byUrgency = (a: ReadableNotification, b: ReadableNotification) =>
  Number(b.ask?.blocking ?? false) - Number(a.ask?.blocking ?? false) || a.createdAt - b.createdAt;
