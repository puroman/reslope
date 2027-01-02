/** What is known about a notification even when its discussion can no longer be read. */
interface Received { id: string; createdAt: number; readAt: number | null }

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
  /**
   * The artifact, while this person can open it at its main address. `versionId` is the version that was meant, or the one they
   * open now if they may not read that. The picture is of the artifact and can be newer. A server without `notification-artifact` never sends it.
   */
  artifact?: { slug: string; versionId: string; thumbnailVersion?: string };
  versionNumber: number;
  /** Written through a share link, whose label may be missing. */
  shared: boolean;
  shareLabel: string | null;
}

export type NotificationItem = Received & ({ available: false; /** A message from the server itself, such as about an agent that may publish sites. It has no discussion. */ notice?: string } | { available: true } & Message);
export type ReadableNotification = Extract<NotificationItem, { available: true }>;

/** Newest first. The cursor is null on the last page. */
export interface NotificationPage {
  items: NotificationItem[];
  nextCursor: { time: number; id: string } | null;
}

export interface NotificationBadge { hasUnread: boolean }
