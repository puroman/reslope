import { z } from "zod";
import { errorResponse, privateJson, readOptionalJson } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { commitSignedIn, currentSite, withPermissionCommit } from "@/lib/authorized-commit";
import { requireVisiblePermission } from "@/lib/authz";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { resolvePublicBase } from "@/lib/publish-skill";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { acceptApp, appInvitation, endAppAccess, inviteToApp } from "@/lib/sharing/app-access";
import { SharingRuleError } from "@/lib/sharing/links";
import { judgeSignIn, signInRules } from "@/lib/sign-in-policy";
import { auditor } from "@/lib/token-powers";

type SiteContext = { params: Promise<{ slug: string }> };
const account = z.object({ accountId: z.string().min(1) }).strict();
const target = z.union([account, z.object({ inviteId: z.string().min(1) }).strict()]);
const address = z.object({ email: z.string().trim().toLowerCase().max(254) }).strict();
const allowed = (email: string) => judgeSignIn({ email, emailVerified: true }, signInRules()) !== "refused";

async function namedAccount(request: Request, accountId: string) {
  const session = await resolveSession(request);
  if (!session) throw new AuthError("Sign in to continue.");
  if (session.userId !== accountId) throw new SharingRuleError("Your account changed. Reload before continuing.", 409);
  return session;
}

async function lookup(q: RbacQuery, token: string, user: string | null) {
  const invitation = await appInvitation(q, token, user);
  if (!invitation) return null;
  const visible = await publicationPolicy.externalSite(invitation.site);
  if (!visible.currentVersionId || !await publicationPolicy.allowsVersion(invitation.site, visible.currentVersionId)) return null;
  return { ...invitation, title: visible.title };
}

export async function readAppInvitation(request: Request, token: string) {
  const session = await resolveSession(request);
  const invite = await lookup(rbacQuery, token, session?.userId ?? null);
  if (!invite) return { kind: "gone" };
  if (!invite.joined && !allowed(invite.address)) return { kind: "blocked" };
  if (!session) return { kind: "login" };
  if (!invite.matches) return { kind: "forbidden", account: invite.account };
  return { kind: "invitation", title: invite.title, inviter: invite.inviter, account: invite.account,
    accountId: session.userId, joined: invite.joined };
}

export async function joinApp(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    await assertMutationOrigin(request);
    const { token } = await context.params;
    const session = await namedAccount(request, account.parse(await readOptionalJson(request)).accountId);
    return privateJson(await commitSignedIn(session, async q => {
      const invite = await lookup(q, token, session.userId);
      if (!invite) throw new SharingRuleError("Invitation expired or unavailable.", 410);
      if (!invite.joined && !allowed(invite.address)) throw new SharingRuleError("This server restricts sign-in.", 403);
      await acceptApp(q, invite, session.userId);
      if (!invite.joined) await recordRbacAudit(q, invite.site.tenantId, auditor(session), "app.join", invite.site.id, invite.id);
      return { slug: invite.site.slug };
    }));
  } catch (error) { return errorResponse(error); }
}

export async function changeAppAccess(request: Request, context: SiteContext) {
  try {
    await assertMutationOrigin(request);
    const input = await readOptionalJson(request);
    const removing = request.method === "DELETE" ? target.parse(input) : null;
    const { slug } = await context.params;
    if (removing && "accountId" in removing) {
      const session = await namedAccount(request, removing.accountId);
      const site = await getSiteBySlug(slug);
      if (!site || site.deletedAt) return privateJson({ ok: true });
      await commitSignedIn(session, async q => {
        const current = await currentSite(q, site.id, true);
        if (current && await endAppAccess(q, current, removing))
          await recordRbacAudit(q, current.tenantId, auditor(session), "app.leave", site.id, "");
      });
      return privateJson({ ok: true });
    }
    const site = await getSiteBySlug(slug);
    if (!site || site.deletedAt) throw Object.assign(new Error("site not found"), { statusCode: 404 });
    await requireVisiblePermission(request, site, "site.sharing.manage");
    return await withPermissionCommit(request, site.id, "site.sharing.manage", async (q, current, session) => {
      if (removing) {
        if (await endAppAccess(q, current, removing))
          await recordRbacAudit(q, current.tenantId, auditor(session), "app.revoke", site.id, removing.inviteId);
        return privateJson({ ok: true });
      }
      const { email } = address.parse(input);
      if (!session || !config.oidcEnabled || !allowed(email))
        throw new SharingRuleError("This server does not allow sign-in with that address.", 403);
      const invite = await inviteToApp(q, current, session.userId, email);
      await recordRbacAudit(q, current.tenantId, auditor(session), "app.invite", site.id, invite.id);
      const url = resolvePublicBase(request.headers).replace(/\/+$/, "") + "/v/" + invite.token;
      return privateJson({ ...invite, url }, 201);
    }, { lockSite: true });
  } catch (error) { return errorResponse(error); }
}
