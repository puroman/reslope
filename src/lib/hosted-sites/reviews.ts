// Approvals of one exact version or revision, and who wrote it. A person or an agent never approves their own work.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { forbidden, missing } from "./errors";
import { readState, type By } from "./publishing";

export interface Review {
  id: string;
  /** `version:<id>` or `revision:<id>`. */
  subject: string;
  state: "waiting" | "approved" | "rejected" | "cancelled";
  askedBy: string | null; askedWith: string | null; askedAt: number; note: string | null;
  decidedBy: string | null; decidedWith: string | null; decidedAt: number | null; answer: string | null;
}
const toReview = (row: Row): Review => ({
  id: String(row.id), subject: String(row.subject), state: row.state as Review["state"], askedBy: row.asked_by as string | null, askedWith: row.asked_with as string | null, askedAt: Number(row.asked_at), note: row.note as string | null,
  decidedBy: row.decided_by as string | null, decidedWith: row.decided_with as string | null, decidedAt: row.decided_at == null ? null : Number(row.decided_at), answer: row.answer as string | null,
});

/** One name for an app that is connected, whichever token it used and whichever grant it has now. */
async function identity(q: RbacQuery, credentialId: string): Promise<string> {
  const [kind, id] = [credentialId.slice(0, 4), credentialId.slice(4)];
  const [row] = kind === "agt:" ? await q("SELECT connection_id AS connection FROM hosted_sites_grants WHERE id=$1", [id]) : kind === "oat:" ? await q("SELECT grant_id AS connection FROM oauth_tokens WHERE id=$1", [id]) : [];
  return row?.connection ? "connection:" + row.connection : credentialId;
}
export async function recordAuthor(q: RbacQuery, siteId: string, subject: string, credentialId: string) {
  await q("INSERT INTO hosted_sites_authors(site_id,subject,credential_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [siteId, subject, await identity(q, credentialId)]);
}
/** Whether somebody else wrote it. Null when nobody knows who did. */
export async function wroteOther(q: RbacQuery, siteId: string, subject: string, credentialId: string): Promise<boolean | null> {
  const [author] = await q("SELECT credential_id FROM hosted_sites_authors WHERE site_id=$1 AND subject=$2", [siteId, subject]);
  return author ? author.credential_id !== await identity(q, credentialId) : null;
}

export async function findReview(q: RbacQuery, siteId: string, subject: string) {
  const [row] = await q("SELECT * FROM hosted_sites_reviews WHERE site_id=$1 AND subject=$2", [siteId, subject]);
  return row ? toReview(row) : null;
}
export const isApproved = async (q: RbacQuery, siteId: string, subject: string) => (await findReview(q, siteId, subject))?.state === "approved";

/** For every change that visitors see, and for a plan of one. `sameAs` is an approved revision that this one repeats word for word. */
export async function assertApproved(q: RbacQuery, siteId: string, subject: string, sameAs?: string) {
  if (!(await readState(q, siteId)).requireReview || await isApproved(q, siteId, subject) || (sameAs && await isApproved(q, siteId, sameAs))) return;
  const [kind, id] = subject.split(":");
  throw forbidden("review_required", `This site needs an approval of the exact ${kind} first. Ask for it with review_submit.`, { [kind]: id });
}

/** An approval that is there stays. Anything else waits again. */
export async function askReview(q: RbacQuery, siteId: string, subject: string, note: string | null, by: By, now: number): Promise<Review> {
  await q(`INSERT INTO hosted_sites_reviews(id,site_id,subject,state,asked_by,asked_with,asked_at,note) VALUES($1,$2,$3,'waiting',$4,$5,$6,$7)
    ON CONFLICT(site_id,subject) DO UPDATE SET state='waiting',asked_by=excluded.asked_by,asked_with=excluded.asked_with,asked_at=excluded.asked_at,note=excluded.note,decided_by=NULL,decided_with=NULL,decided_at=NULL,answer=NULL
    WHERE hosted_sites_reviews.state<>'approved'`, [createId("srv"), siteId, subject, by.userId, by.credentialId, now, note]);
  return (await findReview(q, siteId, subject))!;
}
/** Also for work that nobody asked about, and a later rejection takes an approval back. */
export async function decideReview(q: RbacQuery, siteId: string, subject: string, state: "approved" | "rejected", answer: string | null, by: By, now: number): Promise<Review> {
  await q(`INSERT INTO hosted_sites_reviews(id,site_id,subject,state,asked_at,decided_by,decided_with,decided_at,answer) VALUES($1,$2,$3,$4,$5,$6,$7,$5,$8)
    ON CONFLICT(site_id,subject) DO UPDATE SET state=excluded.state,decided_by=excluded.decided_by,decided_with=excluded.decided_with,decided_at=excluded.decided_at,answer=excluded.answer`,
    [createId("srv"), siteId, subject, state, now, by.userId, by.credentialId, answer]);
  return (await findReview(q, siteId, subject))!;
}
export async function withdrawReview(q: RbacQuery, siteId: string, subject: string, now: number): Promise<Review> {
  const rows = await q("UPDATE hosted_sites_reviews SET state='cancelled',decided_at=$3 WHERE site_id=$1 AND subject=$2 AND state='waiting' RETURNING *", [siteId, subject, now]);
  if (!rows.length) throw missing("Request for approval");
  return toReview(rows[0]);
}
export async function listReviews(q: RbacQuery, siteId: string, { state = null, limit, cursor }: { state?: string | null; limit: number; cursor?: string }) {
  const [at, id] = cursor?.split(":") ?? [];
  const rows = await q(`SELECT v.*,r.collection,r.record_id,r.number FROM hosted_sites_reviews v LEFT JOIN hosted_sites_revisions r ON r.site_id=v.site_id AND v.subject='revision:' || r.id
    WHERE v.site_id=$1 AND (CAST($2 AS TEXT) IS NULL OR v.state=$2) AND ($3=0 OR v.asked_at<$3 OR (v.asked_at=$3 AND v.id<$4)) ORDER BY v.asked_at DESC,v.id DESC LIMIT ${Number(limit) + 1}`, [siteId, state, Number(at) || 0, id ?? ""]);
  const last = rows.length > limit ? toReview(rows[limit - 1]) : null;
  return { items: rows.slice(0, limit).map(row => ({ review: toReview(row), collection: row.collection as string | null, record: row.record_id as string | null })), nextCursor: last ? `${last.askedAt}:${last.id}` : null };
}
