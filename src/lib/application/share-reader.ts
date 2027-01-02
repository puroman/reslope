import { readAppInvitation } from "@/lib/application/app-access";
import { usedCapabilities } from "@reslope/contracts/capabilities";
import { readerVisit } from "@/lib/site-author";
import { projectStatus } from "@/lib/artifact-status";
import { config } from "@/lib/config";
import { policy } from "@/lib/settings";
import { afterResponse } from "@/lib/deferred-work";
import { anonIdFromRequest } from "@/lib/anon";
import { errorResponse, privateJson } from "@/lib/api-http";
import { canReadSite, canReadVersion, logShareView, resolveShareAccess } from "@/lib/share";
import { readCardDescription, shareTarget, thumbnailKeyFor } from "@/lib/share-card";
import { resolveSession } from "@/lib/session";
import { sharedElsewhere } from "@/lib/application/site";
import { readerVersionAllowed } from "@/lib/version-access";

export { readCardDescription as readShareDescription } from "@/lib/share-card";

export async function openSharedReader(request: Request, token: string, requestedVersion?: string, resolveTarget = shareTarget) {
  const session = await resolveSession(request);
  const access = await resolveShareAccess(request, token, { session });
  if (!access.ok) return { kind: "denied", reason: access.reason } as const;

  request.headers.set("x-artifact-share", token);
  const target = await resolveTarget(access.share.siteId, requestedVersion ?? access.share.versionId);
  if (!target || !(await canReadVersion(request, target.site, target.version.id, session))) return { kind: "gone" } as const;
  if (target.site.takenDownAt && !(await canReadSite(request, target.site, session))) return { kind: "removed" } as const;

  if (request.method === "GET") {
    afterResponse(() => logShareView(request, access.share, session, anonIdFromRequest(request), target.site, target.version.id));
  }
  return { kind: "read", ...target, share: access.share, userId: session?.userId ?? null } as const;
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  let response: Response;
  try {
    const { token } = await context.params;
    const requestedVersion = new URL(request.url).searchParams.get("version") ?? undefined;
    const reader = new Request(request.url, { method: request.method, headers: request.headers, signal: request.signal });
    const result = /^app_[\w-]{32}$/.test(token)
      ? { kind: "invite" as const } : await openSharedReader(reader, token, requestedVersion);
    if (result.kind === "read") {
      const { site, version, share } = result;
      const anonymous = new Request(request.url, { headers: { "x-artifact-share": token } });
      const publicCard = share.policy === "public" &&
        readerVersionAllowed(site, version.id, share.versionId) &&
        await canReadVersion(anonymous, site, version.id, null);
      const discussion = new URL(request.url).searchParams.get("controls") === "discussion";
      response = privateJson({
        kind: "read",
        status: await projectStatus(reader, site, await resolveSession(reader), version.id),
        slug: site.slug,
        title: site.title,
        description: await readCardDescription(site, version),
        artifactKind: site.kind,
        uses: usedCapabilities(version.capabilities),
        mode: share.mode,
        version: { id: version.id },
        publicCard,
        ...(!result.userId && await sharedElsewhere(site.id, share.id)),
        ...(config.oidcEnabled && policy.createPolicy === "login" && !result.userId ? { forkNeedsLogin: true } : {}),
        ...(publicCard && { cardImageKey: await thumbnailKeyFor(site.id, version.id).catch(() => null) }),
        ...(discussion ? { visit: await readerVisit(site, version.entry, 1, share.versionId), discussion: {
          siteId: site.id, filePath: version.entry, packagePaths: Boolean(version.packageMeta), shareId: share.id,
          userId: result.userId, oidcEnabled: config.oidcEnabled,
        } } : {}),
      });
    } else if (result.kind === "invite") {
      response = privateJson(await readAppInvitation(reader, token));
    } else {
      const reason = result.kind === "denied" ? result.reason : "notFound";
      const kind = reason === "needsLogin" ? "login" : reason === "notInvited" ? "forbidden" :
        reason === "needsPasscode" || reason === "wrongPasscode" ? "passcode" : "gone";
      response = privateJson({ kind });
    }
  } catch (error) {
    response = errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
  }
  response.headers.set("vary", "Cookie, Authorization");
  response.headers.set("referrer-policy", "no-referrer");
  return response;
}
