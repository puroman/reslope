import { GET as siteCardImage } from "@/lib/application/public-card";
import { GET as shareCardImage } from "@/lib/application/share-link-card-image";
import { POST as retiredClaim } from "@/lib/application/retired-site-claim";
import { GET as slackCardImage } from "@/lib/application/slack-card-image";
import { POST as slackEvents } from "@/lib/application/slack-events";
import { identityRouter, withParam, withRequest } from "./identity-router";

export function compatibilityRoutes() {
  return identityRouter({
    "/s/:slug/og-image.png": { GET: withParam("slug", siteCardImage) },
    "/v/:token/og-image.png": { GET: withParam("token", shareCardImage) },
    "/api/v1/artifacts/:slug/claim": { POST: retiredClaim },
    "/api/slack/events": { POST: withRequest(slackEvents) },
    "/api/slack/card/:slug": { GET: withParam("slug", slackCardImage) },
  });
}
