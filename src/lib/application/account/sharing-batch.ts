import { z } from "zod";
import { errorResponse, privateJson } from "../../api-http";
import { requirePermission } from "../../authz";
import { setMainLink } from "../../main-link";
import { changeInBulk } from "../../sharing/bulk";
import { auditor } from "../../token-powers";
import { commitSharing } from "../sharing-input";

const changes = z.strictObject({
  audience: z.enum(["private", "tenant", "login", "anyone"]).optional(),
  comments: z.boolean().optional(), listInDiscover: z.boolean().optional(),
}).refine(({ audience, listInDiscover }) => audience === "anyone" || listInDiscover === undefined, "Discover listing requires anyone access");
const batch = z.strictObject({
  slugs: z.array(z.string().min(1).max(200)).min(1).max(12), changes,
  expectedSnapshot: z.string().optional(), confirmation: z.string().optional(),
});

async function apply(request: Request) {
  const input = batch.parse(await request.json());
  return commitSharing(request, (query, session) => {
    const { userId } = session;
    return changeInBulk(query, input, {
      userId,
      async assertMayShare(site, applying) { await requirePermission(request, site, "site.sharing.manage", session, applying); },
      setByHand: (site, policy) => setMainLink(query, site, policy, { source: "manual", sourceId: null }, auditor(session)),
    });
  });
}

export const POST = (request: Request) => apply(request).then(privateJson).catch(errorResponse);
