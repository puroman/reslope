import { toShareRow } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { EXPIRY_DAYS, SHARE_POLICIES, type SharePolicy, type ShareRow } from "@/lib/types";
import { hashPasscode, newPasscode } from "./passcodes";

type RuleCode = "share_revoked" | "share_revision_conflict" | "user_not_found";
export class SharingRuleError extends Error {
  constructor(message: string, readonly statusCode = 400, readonly code?: RuleCode, readonly revision?: number) {
    super(message);
  }
}

export type LinkInput = Record<string, unknown>;
type Terms = Pick<ShareRow, "policy" | "mode" | "versionId" | "expiresAt" | "label" | "passcodeHash">;
interface LinkContext {
  now: number;
  /** Refuses a policy the artifact's owner may not offer. */
  assertMayOffer(policy: SharePolicy): Promise<void>;
}
export interface Person { userId: string | null; email: string | null; displayName: string | null }
export interface Guest extends Person { grantedAt: number; pending: boolean }

const NEW_LINK: Terms = { policy: "login", mode: "view", versionId: null, expiresAt: null, label: null, passcodeHash: null };
const MODES = ["view", "comment", "edit"];
const DAY_MS = 86_400_000;

function text(value: unknown, message: string): string {
  if (typeof value !== "string") throw new SharingRuleError(message);
  return value.trim();
}

export function readPolicy(value: unknown, fallback: SharePolicy): SharePolicy {
  const policy = value === "email" ? "people" : value ?? fallback; // Published CLI and MCP versions send "email".
  if (!SHARE_POLICIES.includes(policy as SharePolicy)) throw new SharingRuleError(`policy must be one of ${SHARE_POLICIES.join(" / ")}`);
  return policy as SharePolicy;
}

export function readExpiry(days: unknown, now: number): number | null {
  if (days === null) return null;
  if (!EXPIRY_DAYS.includes(days as number)) throw new SharingRuleError(`expiresInDays must be one of ${EXPIRY_DAYS.join(" / ")}; omit it for a link that never expires`);
  return now + (days as number) * DAY_MS;
}

export function readLabel(value: unknown): string | null {
  const label = text(value ?? "", "label must be a string");
  if (label.length > 80) throw new SharingRuleError("The label is too long (at most 80 characters)");
  return label || null;
}

function readPasscode(value: unknown): string | undefined {
  const code = text(value ?? "", "passcode must be a string");
  if (!code) return undefined;
  if (code.length < 4 || code.length > 64) throw new SharingRuleError("The passcode must be 4–64 characters long");
  if (/\s/.test(code)) throw new SharingRuleError("The passcode cannot contain whitespace");
  return code;
}

function readEmail(value: unknown): string {
  const email = text(value, "email is required").toLowerCase();
  if (!email) throw new SharingRuleError("email is required");
  if (email.length > 254) throw new SharingRuleError("The email is too long");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SharingRuleError("The email format is invalid");
  return email;
}

async function readTerms(q: RbacQuery, siteId: string, input: LinkInput, current: Terms, now: number): Promise<Terms & { passcode?: string }> {
  const policy = readPolicy(input.policy, current.policy);
  const mode = input.mode === undefined ? current.mode : input.mode;
  if (!MODES.includes(mode as string)) throw new SharingRuleError("mode must be view, comment or edit");
  const versionId = input.versionId === undefined ? current.versionId : input.versionId;
  if (versionId !== null) {
    if (typeof versionId !== "string" || !versionId) throw new SharingRuleError("versionId must be a version id or null");
    if (!(await q("SELECT id FROM versions WHERE id=$1 AND site_id=$2", [versionId, siteId])).length) throw new SharingRuleError("Version does not belong to this site");
    if (mode === "edit") throw new SharingRuleError("Fixed-version links cannot grant editing");
  }
  const chosen = readPasscode(input.passcode);
  if (chosen && policy !== "passcode") throw new SharingRuleError("A passcode only applies to links with policy=passcode");
  const terms = {
    policy, mode: mode as Terms["mode"], versionId,
    label: input.label === undefined ? current.label : readLabel(input.label),
    expiresAt: input.expiresInDays === undefined ? current.expiresAt : readExpiry(input.expiresInDays, now),
  };
  if (policy !== "passcode") return { ...terms, passcodeHash: null };
  if (chosen) return { ...terms, passcodeHash: hashPasscode(chosen) };
  if (current.passcodeHash) return { ...terms, passcodeHash: current.passcodeHash };
  const passcode = newPasscode();
  return { ...terms, passcodeHash: hashPasscode(passcode), passcode };
}

/** Whether a change lets the link's visitors do more, see another version or come back for longer. */
function widens(before: Terms, after: Terms): boolean {
  return MODES.indexOf(after.mode) > MODES.indexOf(before.mode)
    || before.versionId !== null && after.versionId !== before.versionId
    || before.expiresAt !== null && (after.expiresAt === null || after.expiresAt > before.expiresAt);
}

/** Terms for a link to create. `passcode` is set only when it was generated, so the caller can show it once. */
export async function newLinkTerms(q: RbacQuery, siteId: string, input: LinkInput, context: LinkContext) {
  const terms = await readTerms(q, siteId, input, NEW_LINK, context.now);
  await context.assertMayOffer(terms.policy);
  return terms;
}

export async function changeLink(q: RbacQuery, link: { id: string; siteId: string }, input: LinkInput, context: LinkContext & { by: string | null }) {
  const [row] = await q("SELECT * FROM site_shares WHERE id=$1 AND site_id=$2 AND revoked_at IS NULL", [link.id, link.siteId]);
  if (!row) throw revokedLink();
  const current = toShareRow(row), seen = input.expectedRevision;
  if (seen !== undefined && !(Number.isSafeInteger(seen) && Number(seen) >= 0)) throw new SharingRuleError("expectedRevision must be a nonnegative integer");
  if (seen !== undefined && seen !== current.revision) throw new SharingRuleError("Share changed; reload it before saving", 409, "share_revision_conflict", current.revision);

  const { passcode, ...next } = await readTerms(q, link.siteId, input, current, context.now);
  if (next.policy !== current.policy || widens(current, next)) await context.assertMayOffer(next.policy);
  if (input.grants !== undefined) {
    if (next.policy !== "people") throw new SharingRuleError("A guest list only applies to policy=people");
    await replaceGuests(q, link.id, input.grants, context);
  }
  const accessChanged = input.grants !== undefined || (["policy", "mode", "versionId", "expiresAt", "passcodeHash"] as const).some(key => next[key] !== current[key]);
  const [saved] = await q(
    `UPDATE site_shares SET policy=$2,mode=$3,version_id=$4,expires_at=$5,label=$6,passcode_hash=$7,
       revision=revision+1,access_revision=access_revision+$8 WHERE id=$1 RETURNING *`,
    [link.id, next.policy, next.mode, next.versionId, next.expiresAt, next.label, next.passcodeHash, Number(accessChanged)],
  );
  return { share: toShareRow(saved), passcode };
}

export const revokedLink = () => new SharingRuleError("This share has been revoked; create a new link", 409, "share_revoked");

/** Ends one link, or every link of the artifact. A revoked link never comes back. */
export async function revokeLinks(q: RbacQuery, siteId: string, now: number, linkId?: string): Promise<void> {
  await q(
    `UPDATE site_shares SET revoked_at=$1,revision=revision+1,access_revision=access_revision+1
      WHERE site_id=$2 AND revoked_at IS NULL${linkId ? " AND id=$3" : ""}`,
    linkId ? [now, siteId, linkId] : [now, siteId],
  );
}

/** The person an invitation names, or null for an unknown account id. An address without an account is still a person. */
export async function findPerson(q: RbacQuery, target: { userId?: unknown; email?: unknown }): Promise<Person | null> {
  const userId = typeof target.userId === "string" ? target.userId.trim() : "";
  const email = userId ? null : readEmail(target.email);
  const [user] = userId
    ? await q("SELECT id,email,email_verified,display_name FROM users WHERE id=$1", [userId])
    : await q("SELECT id,email,email_verified,display_name FROM users WHERE LOWER(email)=$1 AND email_verified=TRUE ORDER BY created_at,id LIMIT 1", [email]);
  if (user) return { userId: String(user.id), email: user.email_verified ? user.email as string | null : null, displayName: user.display_name as string | null };
  return email ? { userId: null, email, displayName: null } : null;
}

type Invitation = Pick<Person, "userId" | "email">;
const invitationFor = (person: Person): Invitation => person.userId ? { userId: person.userId, email: null } : { userId: null, email: person.email };

async function insertInvitation(q: RbacQuery, linkId: string, invitation: Invitation, context: { by: string | null; now: number }) {
  return q(
    "INSERT INTO share_grants(share_id,user_id,email,granted_by,granted_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING share_id",
    [linkId, invitation.userId, invitation.email, context.by, context.now],
  );
}

async function guestsChanged(q: RbacQuery, linkId: string) {
  await q("UPDATE site_shares SET revision=revision+1,access_revision=access_revision+1 WHERE id=$1", [linkId]);
}

export async function invite(q: RbacQuery, linkId: string, person: Person, context: { by: string | null; now: number }): Promise<void> {
  if (!(await q("SELECT id FROM site_shares WHERE id=$1 AND revoked_at IS NULL", [linkId])).length) throw revokedLink();
  if ((await insertInvitation(q, linkId, invitationFor(person), context)).length) await guestsChanged(q, linkId);
}

/** Removes a person under every name they were invited by, so neither their account nor their address still opens the link. */
export async function uninvite(q: RbacQuery, linkId: string, target: { userId: string } | { email: string }): Promise<void> {
  const [where, key] = "userId" in target
    ? ["user_id=$2 OR LOWER(email)=(SELECT LOWER(email) FROM users WHERE id=$2 AND email_verified=TRUE)", target.userId]
    : ["LOWER(email)=$2 OR user_id IN (SELECT id FROM users WHERE LOWER(email)=$2 AND email_verified=TRUE)", readEmail(target.email)];
  if ((await q(`DELETE FROM share_grants WHERE share_id=$1 AND (${where}) RETURNING share_id`, [linkId, key])).length) await guestsChanged(q, linkId);
}

async function replaceGuests(q: RbacQuery, linkId: string, list: unknown, context: { by: string | null; now: number }): Promise<void> {
  if (!Array.isArray(list) || list.length > 500) throw new SharingRuleError("grants must be an array of at most 500 people");
  const before = await q("SELECT user_id,email FROM share_grants WHERE share_id=$1", [linkId]) as { user_id: string | null; email: string | null }[];
  const wanted: Invitation[] = [];
  for (const target of list) {
    if (!target || typeof target !== "object") throw new SharingRuleError("Each grant requires a userId or email");
    const person = await findPerson(q, target);
    if (!person) throw new SharingRuleError("User not found");
    // Someone invited by address keeps that invitation, with its date and author, after they sign in. If their account is listed as well, both stay.
    const listed = target.userId && before.some(old => old.user_id === person.userId);
    const pending = !listed && before.find(old => old.email && old.email.toLowerCase() === person.email?.toLowerCase());
    wanted.push(pending ? { userId: null, email: pending.email } : invitationFor(person));
  }
  for (const old of before) {
    if (wanted.some(kept => kept.userId === old.user_id && kept.email === old.email)) continue;
    await q(`DELETE FROM share_grants WHERE share_id=$1 AND ${old.user_id ? "user_id" : "email"}=$2`, [linkId, old.user_id ?? old.email]);
  }
  for (const invitation of wanted) await insertInvitation(q, linkId, invitation, context);
}

/** Guests of the artifact's links, by link id. */
export async function listGuests(q: RbacQuery, siteId: string, linkId?: string): Promise<Map<string, Guest[]>> {
  const rows = await q(
    `SELECT g.share_id,g.user_id,g.email,g.granted_at,u.display_name,u.email AS account_email,u.email_verified
       FROM share_grants g JOIN site_shares s ON s.id=g.share_id LEFT JOIN users u ON u.id=g.user_id
      WHERE s.site_id=$1${linkId ? " AND s.id=$2" : ""} ORDER BY g.granted_at,COALESCE(g.user_id,g.email)`,
    linkId ? [siteId, linkId] : [siteId],
  );
  const guests = new Map<string, Guest[]>();
  for (const row of rows) {
    const list = guests.get(String(row.share_id)) ?? [];
    list.push({
      userId: row.user_id as string | null,
      email: (row.user_id ? row.email_verified ? row.account_email : null : row.email) as string | null,
      displayName: row.display_name as string | null,
      grantedAt: Number(row.granted_at),
      pending: !row.user_id,
    });
    guests.set(String(row.share_id), list);
  }
  return guests;
}
