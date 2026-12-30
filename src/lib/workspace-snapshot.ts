import type { RbacQuery } from "@/lib/rbac-store";

export class WorkspaceSnapshotError extends Error {
  readonly statusCode = 409;
  constructor() { super("This artifact is a shared template snapshot. Make a private copy or remove the workspace template first."); }
}

/** Only a newly created, separate artifact can become a workspace snapshot.
 * Its files, live data and connectors stay frozen until the template is removed. */
export async function assertNotWorkspaceSnapshot(q: RbacQuery, id: string) {
  const [active] = await q("SELECT id FROM artifact_templates WHERE site_id=$1 AND scope='workspace' LIMIT 1", [id]);
  if (active) throw new WorkspaceSnapshotError();
}
