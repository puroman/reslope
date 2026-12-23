import type { SharingPolicy, ViewerAccessChoice, ViewerAccessState } from "@reslope/contracts/sharing-policy";

export function viewerAccessOptions({ inherited }: Pick<ViewerAccessState, "inherited">): [ViewerAccessChoice, string][] {
  return [["inherit", inherited === "edit" ? "Default (can edit)" : "Default (can view)"], ["edit", "Can edit"], ["view", "Can view"]];
}

/** Only an account can edit, so the choice matters where the link admits people by their sign-in. */
export const viewersCouldEdit = (audience: SharingPolicy["audience"]) => audience !== "private" && audience !== "passcode";

export function viewerAccessHint(audience: SharingPolicy["audience"], { effective }: Pick<ViewerAccessState, "effective">): string {
  if (effective === "view") return "Only people you add as editors can change the content.";
  return audience === "tenant" || audience === "login"
    ? "People who open the link can change the content. Each change is a new version you can roll back."
    : "Every signed-in account on this server can change the content. Each change is a new version you can roll back.";
}
