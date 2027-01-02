// Comments on records. Each keeps the revision that its author read, and the one that settled it.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { missing } from "./errors";
import type { RecordKey } from "./records";

export interface Note {
  id: string; collection: string; record: string; field: string | null; quote: string | null; parentId: string | null; revision: string; body: string;
  userId: string; credentialId: string; createdAt: number; resolvedAt: number | null; resolvedBy: string | null; addressedBy: string | null;
}
const toNote = (row: Row): Note => ({
  id: String(row.id), collection: String(row.collection), record: String(row.record_id), field: row.field as string | null, quote: row.quote as string | null, parentId: row.parent_id as string | null, revision: String(row.revision_id), body: String(row.body),
  userId: String(row.user_id), credentialId: String(row.credential_id), createdAt: Number(row.created_at), resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at), resolvedBy: row.resolved_by as string | null, addressedBy: row.addressed_by as string | null,
});
export async function noteOf(q: RbacQuery, siteId: string, id: string): Promise<Note> {
  const [row] = await q("SELECT * FROM hosted_sites_notes WHERE site_id=$1 AND id=$2", [siteId, id]);
  if (!row) throw missing("Comment");
  return toNote(row);
}
export async function addNote(q: RbacQuery, { siteId, collection, id }: RecordKey, note: Pick<Note, "field" | "quote" | "parentId" | "revision" | "body" | "userId" | "credentialId">, now: number): Promise<Note> {
  const [row] = await q("INSERT INTO hosted_sites_notes(id,site_id,collection,record_id,field,quote,parent_id,revision_id,body,user_id,credential_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *",
    [createId("cmt"), siteId, collection, id, note.field, note.quote, note.parentId, note.revision, note.body, note.userId, note.credentialId, now]);
  return toNote(row);
}
export async function settleNote(q: RbacQuery, siteId: string, id: string, by: { credentialId: string; revision: string | null } | null, now: number): Promise<Note> {
  const [row] = await q("UPDATE hosted_sites_notes SET resolved_at=$3,resolved_by=$4,addressed_by=$5 WHERE site_id=$1 AND id=$2 RETURNING *", [siteId, id, by ? now : null, by?.credentialId ?? null, by?.revision ?? null]);
  return toNote(row);
}
/** Each comment with its answers, newest first. */
export async function listNotes(q: RbacQuery, siteId: string, { collection = null, record = null, state = null, limit, cursor }: { collection?: string | null; record?: string | null; state?: "open" | "resolved" | null; limit: number; cursor?: string }) {
  const [at, id] = cursor?.split(":") ?? [];
  const rows = await q(`SELECT * FROM hosted_sites_notes WHERE site_id=$1 AND parent_id IS NULL AND (CAST($2 AS TEXT) IS NULL OR collection=$2) AND (CAST($3 AS TEXT) IS NULL OR record_id=$3)
    ${state ? `AND resolved_at IS ${state === "open" ? "" : "NOT "}NULL` : ""} AND ($4=0 OR created_at<$4 OR (created_at=$4 AND id<$5)) ORDER BY created_at DESC,id DESC LIMIT ${Number(limit) + 1}`, [siteId, collection, record, Number(at) || 0, id ?? ""]);
  const notes = rows.slice(0, limit).map(toNote), last = rows.length > limit ? notes.at(-1)! : null;
  const answers = notes.length ? (await q(`SELECT * FROM hosted_sites_notes WHERE site_id=$1 AND parent_id IN (${notes.map((_, index) => `$${index + 2}`).join(",")}) ORDER BY created_at,id`, [siteId, ...notes.map(note => note.id)])).map(toNote) : [];
  return { notes: notes.map(note => ({ ...note, answers: answers.filter(answer => answer.parentId === note.id) })), nextCursor: last ? `${last.createdAt}:${last.id}` : null };
}
