import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import type { NotificationItem, NotificationPage } from "@reslope/contracts/notifications";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";

const DAY = 86_400_000;
const PAGE = 30;

export interface Inbox {
  q: RbacQuery;
  userId: string;
  retentionDays: number;
  /** The discussion's own access check: its site, or null when this person cannot read it now. */
  openSpace(scope: CommentScope): Promise<Site | null>;
  /** The version of the artifact that this person can open now at its main address, for a discussion about `versionId`. Null when none. */
  openVersion(site: Site, versionId: string): Promise<string | null>;
  /** The workspaces whose people this person may see. */
  peopleTenants(): Promise<Set<string>>;
}
export type NotificationCursor = NonNullable<NotificationPage["nextCursor"]>;

const SPACE = "sp.id AS space_id,sp.site_id,sp.version_id,sp.kind,sp.share_id";
const ENTRY = `n.id,n.created_at,n.read_at,n.reason,e.actor_kind,m.id AS message_id,m.thread_id,m.deleted_at,${SPACE}`;
const INBOX = `FROM user_notifications n JOIN notification_events e ON e.id=n.event_id
  JOIN comment_messages m ON m.id=e.message_id JOIN comment_threads th ON th.id=m.thread_id JOIN comment_spaces sp ON sp.id=th.space_id
  WHERE n.recipient_user_id=$1 AND n.created_at>$2`;
const UNREAD = `AND n.read_at IS NULL AND m.deleted_at IS NULL
  AND EXISTS(SELECT 1 FROM sites s WHERE s.id=sp.site_id AND s.deleted_at IS NULL)`;

const owned = (inbox: Inbox) => [inbox.userId, Date.now() - inbox.retentionDays * DAY];
const scopeOf = (row: Row): CommentScope => ({
  siteId: String(row.site_id), versionId: String(row.version_id),
  entry: row.kind === "main" ? { kind: "main" } : { kind: "share", shareId: String(row.share_id) },
});

interface Opened { site: Site; versionId: string | null }

/** Checks each discussion space and its artifact once per page, however many notifications point into it. */
function spaceAccess(inbox: Inbox) {
  const spaces = new Map<string, Promise<Opened | null>>();
  async function check(scope: CommentScope): Promise<Opened | null> {
    const site = await inbox.openSpace(scope);
    return site && { site, versionId: await inbox.openVersion(site, scope.versionId) };
  }
  return (row: Row) => {
    const id = String(row.space_id);
    const opened = spaces.get(id) ?? check(scopeOf(row));
    spaces.set(id, opened);
    return opened;
  };
}

/** Loads what a notification shows. Check the access afterwards: a text that was read later could be one that the person may no longer see. */
async function messageContent(q: RbacQuery, messageIds: string[]): Promise<Map<string, Row>> {
  if (!messageIds.length) return new Map();
  const rows = await q(
    `WITH page AS (
      SELECT m.id,COALESCE(m.rich_content ->> 'body',m.body) AS body,u.display_name,u.public_display_name,sh.label AS share_label,sp.version_id,
        (SELECT t.version_id || CASE WHEN t.preview_revision>0 THEN '.p' || CAST(t.preview_revision AS TEXT) ELSE '' END
          FROM site_thumbnails t WHERE t.status='ready' AND t.site_id=sp.site_id) AS thumbnail_version
      FROM comment_messages m JOIN comment_threads th ON th.id=m.thread_id JOIN comment_spaces sp ON sp.id=th.space_id
      LEFT JOIN users u ON u.id=m.author_user_id LEFT JOIN site_shares sh ON sh.id=sp.share_id
      WHERE m.id IN (${messageIds.map((_, index) => `$${index + 1}`).join(",")}) AND m.deleted_at IS NULL
    ), numbered AS (
      SELECT cur.id,COUNT(*) AS number FROM versions cur
      JOIN versions v ON v.site_id=cur.site_id AND (v.created_at<cur.created_at OR v.id=cur.id)
      WHERE cur.id IN (SELECT version_id FROM page) GROUP BY cur.id
    ) SELECT page.*,numbered.number FROM page JOIN numbered ON numbered.id=page.version_id`,
    messageIds,
  );
  return new Map(rows.map(row => [String(row.id), row]));
}

function present(row: Row, opened: Opened | null, content: Row | undefined, tenants: Set<string>): NotificationItem {
  const base = {
    id: String(row.id), createdAt: Number(row.created_at), readAt: row.read_at == null ? null : Number(row.read_at),
  };
  if (!opened || !content) return { ...base, available: false };
  const { site, versionId } = opened;
  const author = tenants.has(site.tenantId) ? content.display_name : content.public_display_name;
  return {
    ...base, available: true,
    mentioned: row.reason === "mention",
    author: author == null ? null : String(author),
    agent: row.actor_kind === "agent",
    excerpt: String(content.body).slice(0, 240),
    siteTitle: site.title,
    ...(versionId && { artifact: {
      slug: site.slug, versionId, ...(content.thumbnail_version != null && { thumbnailVersion: String(content.thumbnail_version) }),
    } }),
    versionNumber: Number(content.number),
    shareLabel: content.share_label ? String(content.share_label) : null,
    shared: row.kind === "share",
    threadId: String(row.thread_id),
    messageId: String(row.message_id),
  };
}

export async function listNotifications(
  inbox: Inbox, { unread = false, before }: { unread?: boolean; before?: NotificationCursor } = {},
): Promise<NotificationPage> {
  for (let cursor = before; ;) {
    const rows = await inbox.q(
      `SELECT ${ENTRY} ${INBOX} ${unread ? UNREAD : ""} ${cursor ? "AND (n.created_at<$3 OR (n.created_at=$3 AND n.id<$4))" : ""}
      ORDER BY n.created_at DESC,n.id DESC LIMIT ${PAGE + 1}`,
      [...owned(inbox), ...(cursor ? [cursor.time, cursor.id] : [])],
    );
    const content = await messageContent(inbox.q, rows.slice(0, PAGE).filter(row => row.deleted_at == null).map(row => String(row.message_id)));
    const open = spaceAccess(inbox), tenants = await inbox.peopleTenants();
    const page: { row: Row; opened: Opened | null }[] = [];
    for (const row of rows.slice(0, PAGE)) page.push({ row, opened: row.deleted_at == null ? await open(row) : null });
    const items = page.map(({ row, opened }) => present(row, opened, content.get(String(row.message_id)), tenants))
      .filter(item => !unread || item.available);
    const last = page.at(-1)?.row;
    const nextCursor = last && rows.length > PAGE ? { time: Number(last.created_at), id: String(last.id) } : null;
    if (!unread || items.length || !nextCursor) return { items, nextCursor };
    cursor = nextCursor; // Every unread entry here is hidden; the next page may still hold a readable one.
  }
}

export async function hasUnreadNotifications(inbox: Inbox): Promise<boolean> {
  const spaces = await inbox.q(
    `SELECT ${SPACE} ${INBOX} ${UNREAD}
    GROUP BY sp.id,sp.site_id,sp.version_id,sp.kind,sp.share_id ORDER BY MAX(n.created_at) DESC`,
    owned(inbox),
  );
  for (const row of spaces) if (await inbox.openSpace(scopeOf(row))) return true;
  return false;
}

export async function notificationTarget(inbox: Inbox, id: string) {
  const [row] = await inbox.q(`SELECT ${ENTRY} ${INBOX} AND n.id=$3`, [...owned(inbox), id]);
  if (!row || row.deleted_at != null) return null;
  const scope = scopeOf(row), site = await inbox.openSpace(scope);
  return site && { site, scope, threadId: String(row.thread_id), messageId: String(row.message_id) };
}

/** Marks one notification when `id` is given, otherwise everything created up to `through`. */
export async function markNotificationsRead(
  q: RbacQuery, userId: string, { id, through }: { id?: string; through?: number },
): Promise<void> {
  const now = Date.now();
  await q(
    `UPDATE user_notifications SET read_at=$1 WHERE recipient_user_id=$2 AND read_at IS NULL AND ${id === undefined ? "created_at<=$3" : "id=$3"}`,
    [now, userId, id ?? Math.min(through ?? now, now)],
  );
}

/** Reads the stored retention itself so a replica with a stale settings cache cannot delete early. */
export async function pruneNotifications(q: RbacQuery, now: number, defaultRetentionDays: number): Promise<void> {
  const [stored] = await q("SELECT value FROM settings WHERE scope='global' AND key='notificationRetentionDays'");
  let days = defaultRetentionDays;
  try { if (stored) days = JSON.parse(String(stored.value)); } catch { return; }
  if (!Number.isInteger(days) || days < 1 || days > 3650) return;
  await q(
    "DELETE FROM notification_events WHERE id IN (SELECT id FROM notification_events WHERE created_at<$1 ORDER BY created_at LIMIT 1000)",
    [now - days * DAY],
  );
  await q(
    "DELETE FROM share_access_receipts WHERE (user_id,space_id) IN (SELECT user_id,space_id FROM share_access_receipts WHERE expires_at<$1 OR revoked_at IS NOT NULL LIMIT 1000)",
    [now],
  );
}
