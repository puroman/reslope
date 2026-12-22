import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

/** Follows a discussion on first participation. An earlier choice, including unfollow, wins. */
export async function autoFollow(q: RbacQuery, threadId: string, userId: string, source: "create" | "reply", now: number) {
  await q(
    `INSERT INTO comment_subscriptions(thread_id,user_id,state,source,created_at,updated_at) VALUES($1,$2,'following',$3,$4,$4)
    ON CONFLICT(thread_id,user_id) DO NOTHING`,
    [threadId, userId, source, now],
  );
}

export async function setFollowing(q: RbacQuery, threadId: string, userId: string, following: boolean) {
  await q(
    `INSERT INTO comment_subscriptions(thread_id,user_id,state,source,created_at,updated_at) VALUES($1,$2,$3,'manual',$4,$4)
    ON CONFLICT(thread_id,user_id) DO UPDATE SET state=excluded.state,source='manual',updated_at=excluded.updated_at`,
    [threadId, userId, following ? "following" : "unfollowed", Date.now()],
  );
}

export async function isFollowing(q: RbacQuery, threadId: string, userId: string): Promise<boolean> {
  const [row] = await q("SELECT state FROM comment_subscriptions WHERE thread_id=$1 AND user_id=$2", [threadId, userId]);
  return row?.state === "following";
}

/** Records a reply once and delivers it to every active follower except its author. */
export async function recordReply(q: RbacQuery, threadId: string, messageId: string, actorId: string, agent: boolean, now: number) {
  const [event] = await q(
    `INSERT INTO notification_events(id,type,message_id,actor_user_id,actor_kind,created_at) VALUES($1,'comment.reply_created',$2,$3,$4,$5)
    ON CONFLICT(type,message_id) DO NOTHING RETURNING id`,
    [createId("nev"), messageId, actorId, agent ? "agent" : "user", now],
  );
  if (!event) return;
  await q(
    `INSERT INTO user_notifications(id,event_id,recipient_user_id,created_at)
    SELECT $1 || '_' || sub.user_id,$1,sub.user_id,$3 FROM comment_subscriptions sub JOIN users u ON u.id=sub.user_id
    WHERE sub.thread_id=$2 AND sub.state='following' AND sub.user_id<>$4 AND u.disabled_at IS NULL
    ON CONFLICT(event_id,recipient_user_id) DO NOTHING`,
    [String(event.id), threadId, now, actorId],
  );
}
