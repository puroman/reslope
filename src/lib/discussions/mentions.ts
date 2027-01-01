import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { MENTION_CANDIDATE_LIMIT, type CommentMention, type MentionCandidatePage } from "@reslope/contracts/discussions/mention-types";
import { cut, fail, parameters, type Query } from "./model";

export interface MentionAudience {
  scope: CommentScope;
  authorId: string;
  ownerId: string | null;
  newId(prefix: string): string;
  /** The column over `u` with the names that the author may see. */
  nameColumn(): Promise<string>;
  /** Whether this person can open the discussion now. */
  canRead(userId: string): Promise<boolean>;
}

const labelOf = (name: unknown) => cut(String(name ?? ""), 100);

/** The artifact's people and everyone who wrote here, as SQL over `u`. Being listed grants nothing: `canRead` decides. */
function audienceSql({ scope, ownerId }: MentionAudience, bind: ReturnType<typeof parameters>["bind"]) {
  const site = bind(scope.siteId), version = bind(scope.versionId);
  const share = scope.entry.kind === "share" ? bind(scope.entry.shareId) : null;
  const member = `(u.id=${bind(ownerId)} OR EXISTS (SELECT 1 FROM authorization_site_members mem WHERE mem.site_id=${site} AND mem.user_id=u.id${share ? " AND mem.role='admin'" : ""}))`;
  const space = `sp.site_id=${site} AND sp.version_id=${version} AND sp.share_id${share ? `=${share}` : " IS NULL"}`;
  const wrote = `EXISTS (SELECT 1 FROM comment_messages m JOIN comment_threads th ON th.id=m.thread_id JOIN comment_spaces sp ON sp.id=th.space_id
    WHERE m.author_user_id=u.id AND m.deleted_at IS NULL AND ${space})`;
  if (!share) return { member, listed: `(${member} OR ${wrote})` };
  const now = bind(Date.now());
  // A link's readers count only while the link still admits them, and a visit to another version only for somebody who wrote here.
  const admitted = (visit: string) => `EXISTS (SELECT 1 FROM share_access_receipts r JOIN comment_spaces sp ON sp.id=r.space_id JOIN site_shares sh ON sh.id=sp.share_id JOIN sites s ON s.id=sp.site_id
    WHERE r.user_id=u.id AND ${visit} AND r.tenant_id=s.tenant_id AND r.revoked_at IS NULL AND r.expires_at>${now}
    AND r.access_revision=sh.access_revision AND sh.revoked_at IS NULL AND (sh.expires_at IS NULL OR sh.expires_at>${now}) AND sh.mode IN ('comment','edit'))`;
  const anyMember = `EXISTS (SELECT 1 FROM authorization_site_members mem WHERE mem.site_id=${site} AND mem.user_id=u.id)`;
  return { member, listed: `(${member} OR (${admitted(space)} AND ${anyMember}) OR (${admitted(`sp.site_id=${site} AND sp.share_id=${share}`)} AND ${wrote}))` };
}

export async function mayMention(q: Query, audience: MentionAudience, userId: string) {
  const { params, bind } = parameters();
  const rows = await q(`SELECT u.id FROM users u WHERE u.id=${bind(userId)} AND u.disabled_at IS NULL AND ${audienceSql(audience, bind).listed}`, params);
  return rows.length > 0 && audience.canRead(userId);
}

export async function mentionCandidates(q: Query, audience: MentionAudience, search: string): Promise<MentionCandidatePage> {
  const { params, bind } = parameters();
  const { member, listed } = audienceSql(audience, bind), name = await audience.nameColumn();
  const limit = MENTION_CANDIDATE_LIMIT;
  const candidates = `SELECT u.id,${name} AS name, CASE WHEN ${member} THEN 0 ELSE 1 END AS writer_only FROM users u
    WHERE u.disabled_at IS NULL AND u.id<>${bind(audience.authorId)} AND ${name}<>'' AND ${listed}
    AND LOWER(${name}) LIKE LOWER(${bind(`%${search.replace(/[!%_]/g, "!$&")}%`)}) ESCAPE '!'
    ORDER BY writer_only,name,u.id LIMIT ${limit}`;
  const items: MentionCandidatePage["items"] = [];
  // A viewer may be a member without discussion access. Keep looking through members,
  // but still check at most one page of people known only from old messages.
  let writers = 0;
  for (let offset = 0; ; offset += limit) {
    const rows = await q(`${candidates} OFFSET $${params.length + 1}`, [...params, offset]);
    for (const row of rows) {
      const userId = String(row.id);
      if (await audience.canRead(userId)) items.push({ userId, label: labelOf(row.name) });
      if (row.writer_only) writers++;
      if (items.length === limit || writers === limit) break;
    }
    const truncated = items.length === limit || writers === limit;
    if (truncated || rows.length < limit) {
      items.sort((a, b) => a.label.localeCompare(b.label) || a.userId.localeCompare(b.userId));
      return { items, truncated };
    }
  }
}

/**
 * Makes `mentions` the mentions of a message. Someone already mentioned there stays, even without access,
 * so that an unrelated edit still works. Everyone else must be reachable, and is notified once per message.
 */
export async function syncMentions(
  q: Query, audience: MentionAudience, messageId: string, body: string, mentions: CommentMention[], actorKind: "user" | "agent", now: number,
) {
  const before = new Map((await q("SELECT mentioned_user_id,removed_at FROM comment_mentions WHERE message_id=$1", [messageId]))
    .map(row => [String(row.mentioned_user_id), row.removed_at == null]));
  let end = 0;
  for (const mention of [...mentions].sort((a, b) => a.start - b.start)) {
    if (mention.start < end || mention.end > body.length || body.slice(mention.start, mention.end) !== `@${mention.label}`) fail(400, "Invalid mention range");
    end = mention.end;
    if (before.get(mention.userId)) continue;
    const [recipient] = await q(`SELECT ${await audience.nameColumn()} AS name FROM users u WHERE u.id=$1`, [mention.userId]);
    if (labelOf(recipient?.name) !== mention.label) fail(400, "Mention recipient label changed; select them again");
    if (!await mayMention(q, audience, mention.userId)) fail(400, "Mention recipient is unavailable in this discussion");
  }
  await q("UPDATE comment_mentions SET removed_at=$2 WHERE message_id=$1 AND removed_at IS NULL", [messageId, now]);
  for (const userId of new Set(mentions.map(mention => mention.userId))) {
    await q("INSERT INTO comment_mentions(message_id,mentioned_user_id,created_at) VALUES($1,$2,$3) ON CONFLICT(message_id,mentioned_user_id) DO UPDATE SET removed_at=NULL",
      [messageId, userId, now]);
    if (!before.has(userId) && userId !== audience.authorId) await notify(q, audience, messageId, userId, actorKind, now);
  }
}

/** Joins the notification the message already sent, if any, so that one message never notifies twice. */
async function notify(q: Query, { authorId, newId }: MentionAudience, messageId: string, userId: string, actorKind: string, now: number) {
  const [sent] = await q("SELECT id FROM notification_events WHERE message_id=$1 ORDER BY created_at,id LIMIT 1", [messageId]);
  const [event] = sent ? [sent] : await q(`INSERT INTO notification_events(id,type,message_id,actor_user_id,actor_kind,created_at) VALUES($1,'comment.mentioned',$2,$3,$4,$5)
    ON CONFLICT(type,message_id) DO UPDATE SET id=notification_events.id RETURNING id`, [newId("nev"), messageId, authorId, actorKind, now]);
  await q("INSERT INTO user_notifications(id,event_id,recipient_user_id,reason,created_at) VALUES($1,$2,$3,'mention',$4) ON CONFLICT(event_id,recipient_user_id) DO UPDATE SET reason='mention'",
    [`${event.id}_${userId}`, event.id as string, userId, now]);
}
