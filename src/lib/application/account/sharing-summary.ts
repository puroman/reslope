import type { SharingState } from "@reslope/contracts/sharing-policy";
import { errorResponse, privateJson } from "@/lib/api-http";
import { sharingSession } from "@/lib/application/sharing-input";
import { rbacQuery } from "@/lib/db";
import { getSiteSharing } from "@/lib/main-link";
import { toSite } from "@/lib/metadata-model";

const MOST_SLUGS = 100;

export async function GET(request: Request): Promise<Response> {
  try {
    const { userId } = await sharingSession(request);
    const slugs = [...new Set(new URL(request.url).searchParams.getAll("slug"))].slice(0, MOST_SLUGS);
    const marks = slugs.map((_, index) => `$${index + 2}`).join(",");
    const rows = slugs.length ? await rbacQuery(`SELECT * FROM sites WHERE owner_id=$1 AND deleted_at IS NULL AND slug IN (${marks})`, [userId, ...slugs]) : [];
    const states: Record<string, SharingState> = {};
    for (const site of rows.map(toSite)) states[site.slug] = await getSiteSharing(site);
    const scopes = await rbacQuery("SELECT folder_id FROM sharing_scopes WHERE owner_id=$1 AND enabled=1", [userId]);
    return privateJson({
      states,
      sharedFolders: scopes.flatMap(({ folder_id: folder }) => folder ? [String(folder)] : []),
      allShared: scopes.some(({ folder_id: folder }) => !folder),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
