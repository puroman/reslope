import { z } from "zod";
import { assertPresentedBearerAlive } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { resolveCommentAccess } from "@/lib/comments/access";
import { commentResponse, commentBody } from "@/lib/comments/http";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import type { BrowserNotificationTarget } from "@reslope/contracts/browser";
import { fail } from "@/lib/comments/store";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getSite, getVersion } from "@/lib/db-sites";
import { peopleTenants } from "@/lib/rbac-access";
import { csrfSafe, resolveSession } from "@/lib/session";
import { policy } from "@/lib/settings";
import { safeRelativePath } from "@/lib/storage";
import type { Session } from "@/lib/types";
import { canReadVersion, readableForkVersion } from "@/lib/share";
import {
  listNotifications,
  hasUnreadNotifications,
  markNotificationsRead,
  notificationTarget,
  type Inbox,
} from "@/lib/notifications/service";

async function person(request: Request) {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  return session ?? fail(401, "Sign in to see your notifications");
}
async function openInbox(request: Request, session: Session): Promise<Inbox> {
  await assertSessionCurrent(rbacQuery, session);
  return {
    q: rbacQuery, userId: session.userId, retentionDays: policy.notificationRetentionDays,
    async openSpace(scope) {
      const site = await getSite(scope.siteId);
      return site && describeCommentPermissions(await resolveCommentAccess(request, site, scope, session)).canRead ? site : null;
    },
    // Someone who only has a separate link gets neither the address nor the picture: both belong to the main address.
    openVersion: async (site, versionId) =>
      await readableForkVersion(request, site, session, versionId) ?? readableForkVersion(request, site, session),
    peopleTenants: () => peopleTenants(session),
  };
}
const query = z
  .object({
    unread: z.enum(["1"]).optional(),
    badge: z.enum(["1"]).optional(),
    before: z.coerce.number().int().nonnegative().optional(),
    id: z.string().max(200).optional(),
  })
  .strict();
export function GET(request: Request) {
  return commentResponse(async () => {
    const input = query.parse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    const inbox = await openInbox(request, await person(request));
    if (input.badge) return { hasUnread: await hasUnreadNotifications(inbox) };
    return listNotifications(inbox, {
      unread: Boolean(input.unread),
      before: input.before !== undefined && input.id ? { time: input.before, id: input.id } : undefined,
    });
  });
}
export function POST(request: Request) {
  return commentResponse(async () => {
    const input = z
      .object({
        id: z.string().max(200).optional(),
        through: z.number().int().nonnegative().optional(),
      })
      .strict()
      .parse(await commentBody(request));
    const session = await person(request);
    if (!csrfSafe(request)) fail(403, "Invalid request origin");
    return rbacTransaction(async q => {
      await assertSessionCurrent(q, session);
      await markNotificationsRead(q, session.userId, input);
      return { ok: true };
    });
  });
}

export function readTarget(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return commentResponse(async (): Promise<BrowserNotificationTarget> => {
    const { id } = await params;
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) return fail(404, "Notification not available");
    const url = new URL(request.url);
    url.search = "";
    // Who asks, and nothing else: a share token in the request must not open more than the person can.
    const headers = new Headers();
    for (const name of ["authorization", "cookie", "host", "x-forwarded-proto", ACCOUNT_HEADER]) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const reader = new Request(url, { headers, signal: request.signal });
    const target = await notificationTarget(await openInbox(reader, await person(reader)), id);
    if (!target) return fail(404, "Notification not available");
    const { site, scope, threadId, messageId } = target;
    const versionId = scope.entry.kind === "main" && !await canReadVersion(reader, site, scope.versionId)
      ? site.currentVersionId : scope.versionId;
    const version = await getVersion(versionId);
    if (!version || version.siteId !== site.id) return fail(404, "Notification not available");
    return { slug: site.slug, title: site.title, scope: { siteId: scope.siteId, versionId, entry: scope.entry },
      filePath: safeRelativePath(version.entry, version.packageMeta ? "package" : "website"),
      packagePaths: Boolean(version.packageMeta), threadId, messageId };
  });
}
