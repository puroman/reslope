// Where records come from when another CMS holds them: its address, what of an answer becomes which field, and how the last run ended.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { missing } from "./errors";
import type { By } from "./publishing";

export interface Origin { url: string; items: string | null; idField: string; fields: Record<string, string>; locale: string | null; header: string; prefix: string }
export interface Result { read: number; created: number; changed: number; unchanged: number; failed: { id: string | null; message: string }[] }
export interface Import {
  id: string; siteId: string; name: string; collection: string; origin: Origin; secret: string | null; every: number | null; nextAt: number | null; userId: string; credentialId: string;
  createdAt: number; stoppedReason: string | null; failures: number; lastAt: number | null; lastResult: (Partial<Result> & { ok: boolean; message?: string }) | null;
}
const number = (value: unknown) => value == null ? null : Number(value);
export const toImport = (row: Row): Import => ({
  id: String(row.id), siteId: String(row.site_id), name: String(row.name), collection: String(row.collection), origin: JSON.parse(String(row.source)), secret: row.secret as string | null, every: number(row.every), nextAt: number(row.next_at),
  userId: String(row.user_id), credentialId: String(row.credential_id), createdAt: Number(row.created_at), stoppedReason: row.stopped_reason as string | null, failures: Number(row.failures), lastAt: number(row.last_at),
  lastResult: row.last_result == null ? null : JSON.parse(String(row.last_result)),
});
/** The values of a query can be keys, so only their names are told. */
export const shownUrl = (address: string) => { const url = new URL(address); for (const name of new Set(url.searchParams.keys())) url.searchParams.set(name, "…"); return decodeURI(url.href); };
export const describeImport = ({ name, collection, origin, secret, every, nextAt, credentialId, createdAt, stoppedReason, lastAt, lastResult }: Import) =>
  ({ name, collection, ...origin, url: shownUrl(origin.url), hasKey: secret !== null, everyMinutes: every && every / 60_000, nextAt, stoppedReason, lastAt, lastResult, createdAt, credentialId });

export const listImports = async (q: RbacQuery, siteId: string) => (await q("SELECT * FROM hosted_sites_imports WHERE site_id=$1 ORDER BY name", [siteId])).map(toImport);
export async function findImport(q: RbacQuery, siteId: string, name: string, lock = "") {
  const [row] = await q("SELECT * FROM hosted_sites_imports WHERE site_id=$1 AND name=$2" + lock, [siteId, name]);
  return row ? toImport(row) : null;
}
export async function importOf(q: RbacQuery, siteId: string, name: string, lock = "") {
  const found = await findImport(q, siteId, name, lock);
  if (!found) throw missing("Import");
  return found;
}
/** Whoever sets it answers for what it writes from then on. */
export async function saveImport(q: RbacQuery, { siteId, name, collection, origin, secret, every }: Pick<Import, "siteId" | "name" | "collection" | "origin" | "secret" | "every">, by: By, now: number) {
  const [row] = await q(`INSERT INTO hosted_sites_imports(id,site_id,name,collection,source,secret,every,next_at,user_id,credential_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT(site_id,name) DO UPDATE SET collection=excluded.collection,source=excluded.source,secret=excluded.secret,every=excluded.every,next_at=excluded.next_at,user_id=excluded.user_id,credential_id=excluded.credential_id,stopped_reason=NULL,failures=0 RETURNING *`,
  [createId("sim"), siteId, name, collection, JSON.stringify(origin), secret, every, every && now, by.userId, by.credentialId, now]);
  return toImport(row);
}
export const deleteImport = (q: RbacQuery, { id }: Pick<Import, "id">) => q("DELETE FROM hosted_sites_imports WHERE id=$1", [id]);

/** Takes one import that is due. The others servers see the next time already. */
export async function claimImport(q: RbacQuery, now: number): Promise<Import | null> {
  for (const row of await q("SELECT id,next_at,every FROM hosted_sites_imports WHERE next_at<=$1 ORDER BY next_at LIMIT 10", [now])) {
    const [claimed] = await q("UPDATE hosted_sites_imports SET next_at=$3 WHERE id=$1 AND next_at=$2 RETURNING *", [String(row.id), Number(row.next_at), now + Number(row.every)]);
    if (claimed) return toImport(claimed);
  }
  return null;
}
const MOST_FAILURES = 5;
/** Returns whether it stops here, after too many failures in a row. */
export async function settleImport(q: RbacQuery, { id, failures }: Pick<Import, "id" | "failures">, result: NonNullable<Import["lastResult"]>, now: number): Promise<boolean> {
  const count = result.ok ? 0 : failures + 1, stop = count >= MOST_FAILURES;
  await q(`UPDATE hosted_sites_imports SET last_at=$2,last_result=$3,failures=$4${stop ? ",next_at=NULL,stopped_reason='It failed several times in a row'" : ""} WHERE id=$1`, [id, now, JSON.stringify(result), count]);
  return stop;
}
export const stopImport = (q: RbacQuery, id: string, reason: string) => q("UPDATE hosted_sites_imports SET next_at=NULL,stopped_reason=$2 WHERE id=$1", [id, reason]);

const own = (value: unknown, name: string): unknown => value !== null && typeof value === "object" && Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined;
export const at = (value: unknown, path: string) => path.split(".").reduce(own, value);
/** What an answer holds, as records. An item without an ID that can be one is told of and left out. */
export function itemsOf(answer: unknown, { items, idField, fields }: Origin): { id: string | null; data: Record<string, unknown> }[] | null {
  const list = items === null ? answer : at(answer, items);
  if (!Array.isArray(list)) return null;
  return list.map(item => {
    const id = at(item, idField);
    return { id: typeof id === "string" || typeof id === "number" ? String(id) : null, data: Object.fromEntries(Object.entries(fields).map(([name, path]) => [name, at(item, path) ?? null])) };
  });
}
