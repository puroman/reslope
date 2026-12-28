import type { EffectiveShareRole, ShareAccess, ShareBinding, SharePanelData, ShareRole } from "@reslope/contracts/share-panel";
import type { SharingPolicy, SharingState, ViewerAccessState } from "@reslope/contracts/sharing-policy";
import { sharingRequest } from "./sharing-request";

type Audience = SharingPolicy["audience"];
export type AccessAudience = Exclude<Audience, "public">;
export type LinkState = SharingState & {
  viewerAccess?: ViewerAccessState;
  passcode?: string | null;
  organization?: { name: string; canSelect: boolean };
  links: number;
  members: number;
  canStop: boolean;
  follow: Pick<SharingState, "policy" | "source" | "sourceId" | "sourceName"> | null;
};
/** Everything the Share dialog shows. `link` is null for people who may not change it. */
export interface Sharing { panel: SharePanelData; link: LinkState | null; /** What the artifact is called now, if the server said so. */ title?: string }

/** "public" is open access that the public list also shows. The access menu shows both as "anyone". */
export function accessAudience({ audience }: Pick<SharingPolicy, "audience">): AccessAudience {
  return audience === "public" ? "anyone" : audience;
}
/** Whether the list of people itself lets everyone in, whatever the link says. Undefined while part of the list isn't loaded. */
export function listsEveryone({ bindings, bindingCount }: Pick<SharePanelData, "bindings" | "bindingCount">) {
  return bindings.some(({ subject }) => subject.type === "everyone") || (bindings.length < bindingCount ? undefined : false);
}
export function followsScope({ source }: Pick<SharingState, "source">) {
  return source === "folder" || source === "all";
}
export function canStopSharing(link: LinkState) {
  return link.canStop && (link.policy.audience !== "private" || link.links + link.members > 0 || link.pending || followsScope(link));
}

export const roleLabel: Record<EffectiveShareRole, string> = {
  viewer: "Can view", commenter: "Can comment", editor: "Can edit", "site-admin": "Can manage",
  "tenant-admin": "Manages the workspace · full access", owner: "Owner",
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
