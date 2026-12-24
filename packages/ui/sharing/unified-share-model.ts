import type { EffectiveShareRole, ShareAccess, ShareBinding, SharePanelData, ShareRole } from "@reslope/contracts/share-panel";
import { sharingRequest } from "./sharing-request";

export const roleLabel: Record<EffectiveShareRole, string> = {
  viewer: "Can view", commenter: "Can comment", editor: "Can edit", "site-admin": "Can manage",
  "tenant-admin": "Workspace admin · full access", owner: "Owner",
};
export const roleVerb: Record<ShareRole, string> = { viewer: "view", commenter: "comment", editor: "edit", "site-admin": "manage" };

/** The role someone already has from elsewhere, when it gives more than the direct one. */
export function strongerAccess(direct: ShareRole | null, access: ShareAccess | null): EffectiveShareRole | null {
  const weakestFirst = Object.keys(roleLabel);
  const inherited = access?.inheritedRole;
  return inherited && weakestFirst.indexOf(inherited) > weakestFirst.indexOf(direct ?? "") ? inherited : null;
}

export function shareClipboardText(url: string, passcode: string | null | undefined, passcodeLabel: string) {
  return url + (passcode ? `\n${passcodeLabel}: ${passcode}` : "");
}

/** Creates, changes or, without a role, removes one direct grant. */
export async function writeShareBinding(request: typeof fetch, siteId: string, subject: ShareBinding["subject"],
  current: ShareBinding | null, roleId: ShareRole | null) {
  const grants = "/api/v1/authorization/bindings";
  if (!current) return roleId && sharingRequest<ShareBinding>(request, grants, { method: "POST", body: { resource: { type: "site", id: siteId }, subject, roleId } });
  const grant = `${grants}/${encodeURIComponent(current.id)}`, expectedRevision = current.revision;
  if (roleId) return sharingRequest<ShareBinding>(request, grant, { method: "PATCH", body: { roleId, expectedRevision } });
  await sharingRequest(request, grant, { method: "DELETE", body: { expectedRevision } });
  return null;
}

export function rosterAfterChange(roster: SharePanelData, before: ShareBinding | null, after: ShareBinding | null): SharePanelData {
  const { bindings: rows, nextCursor, bindingCount } = roster;
  const shown = rows.some(row => row.id === before?.id);
  const bindings = shown ? rows.flatMap(row => row.id === before?.id ? after ?? [] : row) : after ? [after, ...rows] : rows;
  return {
    ...roster, bindings,
    bindingCount: bindingCount + Number(Boolean(after)) - Number(Boolean(before)),
    // The cursor counts rows, so one fewer loaded row moves the next page up by one.
    nextCursor: nextCursor && shown && !after ? String(Math.max(0, Number(nextCursor) - 1)) : nextCursor,
  };
}
