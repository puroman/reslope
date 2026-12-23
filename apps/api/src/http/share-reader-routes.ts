import { GET as readCollection } from "@/lib/application/collection-reader";
import { GET as readShare } from "@/lib/application/share-reader";
import { POST as unlockShare } from "@/lib/application/share-unlock";
import { identityRouter, withParam } from "./identity-router";

export function shareReaderRoutes() {
  return identityRouter({
    "/api/collections/:token": { GET: withParam("token", readCollection) },
    "/api/shares/:token": { GET: withParam("token", readShare) },
    "/api/shares/:token/unlock": { POST: withParam("token", unlockShare) },
  });
}
