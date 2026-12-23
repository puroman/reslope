import type { SharingPolicy, ViewerAccessChoice, ViewerAccessState } from "@reslope/contracts/sharing-policy";

export function viewerAccessOptions({ inherited }: Pick<ViewerAccessState, "inherited">): [ViewerAccessChoice, string][] {
  return [["inherit", inherited === "edit" ? "Default (can edit)" : "Default (can view)"], ["edit", "Can edit"], ["view", "Can view"]];
}

/** A passcode never lets people edit. A private artifact offers the choice, so it can be made before sharing. */
export const viewersCouldEdit = (audience: SharingPolicy["audience"]) => audience !== "passcode";

export function viewerAccessHint(audience: SharingPolicy["audience"], { effective }: Pick<ViewerAccessState, "effective">): string {
  if (audience === "private") return effective === "edit" ? "Once you share the link, signed-in people who open it can change the content."
    : "Once you share the link, people who open it can only view. Editors you add can change the content.";
  if (effective === "view") return "Only people you add as editors can change the content.";
  return audience === "tenant" || audience === "login"
    ? "People who open the link can change the content. Each change is a new version you can roll back."
    : "Every signed-in account on this server can change the content. Each change is a new version you can roll back.";
}
