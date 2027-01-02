import { errorResponse, json } from "@/lib/api-http";
import { openLink, presentLink, readInput, type LinkContext } from "@/lib/application/shares";
import { assertOwnerMayLink } from "@/lib/guest";
import { afterLinkChange, linkChanged } from "@/lib/hosted-sites/shares";
import { changeLink, listGuests, revokedLink, revokeLinks } from "@/lib/sharing/links";
import { notifySiteVersion } from "@/lib/site-events";

export async function PATCH(request: Request, context: LinkContext): Promise<Response> {
  try {
    const link = await openLink(request, context);
    if (link.share.revokedAt !== null) throw revokedLink();
    const input = await readInput(request);
    return json(await link.commit(async (q, site, session) => {
      const { share, passcode } = await changeLink(q, link.share, input, {
        now: Date.now(), by: session?.userId ?? null, assertMayOffer: policy => assertOwnerMayLink(q, site, policy),
      });
      await afterLinkChange(q, link.share, share, Date.now());
      return { share: presentLink(share, (await listGuests(q, site.id, share.id)).get(share.id)), passcode };
    }));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: LinkContext): Promise<Response> {
  try {
    const { site, share, commit } = await openLink(request, context), now = Date.now();
    await commit(async q => { await revokeLinks(q, site.id, now, share.id); await linkChanged(q, site.id, share.id, "link_revoked", now); });
    notifySiteVersion(site.id, site.currentVersionId);
    return json({ ok: true, id: share.id, revokedAt: share.revokedAt ?? now });
  } catch (error) {
    return errorResponse(error);
  }
}
