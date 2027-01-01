import { secret } from "@/lib/crypto";
import { createId, toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";
import { findPerson, SharingRuleError } from "./links";
import { moveRevision, readMainLink } from "./main";

const week = 7 * 86_400_000;

export async function isAppMember(q: RbacQuery, site: string, user: string) {
  return !!(await q("SELECT 1 FROM app_members WHERE site_id=$1 AND user_id=$2", [site, user])).length;
}

export async function appInvitations(q: RbacQuery, site: string) {
  const rows = await q(`SELECT id,email,token,joined_at,expires_at FROM app_invitations
    WHERE site_id=$1 AND (joined_at IS NOT NULL OR expires_at>$2) ORDER BY email`, [site, Date.now()]);
  return rows.map(row => ({
    id: String(row.id), email: String(row.email), joined: row.joined_at != null,
    ...(row.joined_at == null && { token: String(row.token), expiresAt: Number(row.expires_at) }),
  }));
}

/** An invitation can be copied again. Reissuing an expired one always changes its secret and ID. */
export async function inviteToApp(q: RbacQuery, site: Site, by: string, email: string) {
  if (!site.ownerId || (await readMainLink(q, site)).policy.audience !== "private")
    throw new SharingRuleError("Set the main link to private before inviting someone to use this app.", 409);
  const person = await findPerson(q, { email });
  if (person?.userId === site.ownerId) throw new SharingRuleError("The owner already has access.");
  const now = Date.now();
  await q("DELETE FROM app_invitations WHERE site_id=$1 AND joined_at IS NULL AND expires_at<=$2", [site.id, now]);
  const [existing] = await q("SELECT id,token,joined_at FROM app_invitations WHERE site_id=$1 AND email=$2", [site.id, email]);
  if (existing?.joined_at != null || (person?.userId && await isAppMember(q, site.id, person.userId)))
    throw new SharingRuleError("This person has already joined.", 409);
  if (existing) return { id: String(existing.id), token: String(existing.token) };
  const id = createId("invite"), token = "app_" + secret(24);
  await q(`INSERT INTO app_invitations(id,token,site_id,invited_by,email,user_id,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, token, site.id, by, email, person?.userId ?? null, now + week]);
  await moveRevision(q, site, now);
  return { id, token };
}

/** The token is a locator, never a credential for the reader, data bridge or preview. */
export async function appInvitation(q: RbacQuery, token: string, userId: string | null) {
  const [row] = await q(`SELECT s.*,i.id AS invitation,i.email AS invited_email,i.user_id AS invited_user,i.joined_at,
    author.public_display_name AS inviter,u.email AS account,u.email_verified,u.display_name AS account_name
    FROM app_invitations i JOIN sites s ON i.site_id=s.id JOIN tenants t ON t.id=s.tenant_id
    LEFT JOIN users author ON author.id=i.invited_by LEFT JOIN users u ON u.id=$2 AND u.disabled_at IS NULL
    WHERE i.token=$1 AND (i.joined_at IS NOT NULL OR i.expires_at>$3)
      AND s.deleted_at IS NULL AND s.taken_down_at IS NULL AND t.disabled_at IS NULL AND s.current_version_id IS NOT NULL`,
    [token, userId, Date.now()]);
  if (!row) return null;
  const site = toSite(row);
  const joined = row.joined_at != null;
  if (!joined && (await readMainLink(q, site)).policy.audience !== "private") return null;
  const address = String(row.invited_email);
  const account = String(row.account || row.account_name || "");
  const matches = !!userId && (joined ? row.invited_user === userId :
    (!row.invited_user || row.invited_user === userId) && !!row.email_verified && account.toLowerCase() === address);
  return { site, id: String(row.invitation), account, address, matches, joined, inviter: row.inviter as string | null };
}

export async function acceptApp(q: RbacQuery, invite: NonNullable<Awaited<ReturnType<typeof appInvitation>>>, user: string) {
  if (!invite.matches) throw new SharingRuleError("Sign in with the invited account.", 403);
  if (invite.joined) return;
  if (await isAppMember(q, invite.site.id, user)) throw new SharingRuleError("This person has already joined.", 409);
  const now = Date.now();
  const changed = await q(`UPDATE app_invitations SET user_id=$2,joined_at=$3
    WHERE id=$1 AND joined_at IS NULL AND expires_at>$3 RETURNING id`, [invite.id, user, now]);
  if (!changed.length) throw new SharingRuleError("The invitation has expired.", 410);
  await moveRevision(q, invite.site, now);
}

export async function endAppAccess(q: RbacQuery, site: Site, target: { inviteId: string } | { accountId: string }) {
  const removed = "inviteId" in target
    ? await q("DELETE FROM app_invitations WHERE site_id=$1 AND id=$2 RETURNING id", [site.id, target.inviteId])
    : await q(`DELETE FROM app_invitations WHERE site_id=$1 AND (user_id=$2 OR (user_id IS NULL AND
        email=(SELECT LOWER(email) FROM users WHERE id=$2 AND email_verified=TRUE))) RETURNING id`, [site.id, target.accountId]);
  if (removed.length) await moveRevision(q, site, Date.now());
  return removed.length > 0;
}
