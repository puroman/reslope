import { changeAppAccess, joinApp } from "@/lib/application/app-access";
import { GET as readCollection } from "@/lib/application/collection-reader";
import { GET as readShare } from "@/lib/application/share-reader";
import { POST as unlockShare } from "@/lib/application/share-unlock";
import { identityRouter, withParam } from "./identity-router";

export function shareReaderRoutes() {
  return identityRouter({
    "/api/v1/artifacts/:slug/app-access": { POST: withParam("slug", changeAppAccess), DELETE: withParam("slug", changeAppAccess) },
    "/api/v1/shares/:token/join": { POST: withParam("token", joinApp) },
    "/api/v1/collections/:token": { GET: withParam("token", readCollection) },
    "/api/v1/shares/:token": { GET: withParam("token", readShare) },
    "/api/v1/shares/:token/unlock": { POST: withParam("token", unlockShare) },
  });
}
