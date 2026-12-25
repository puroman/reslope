import type { ViewerAccessChoice, ViewerAccessState } from "@reslope/contracts/sharing-policy";

export function viewerAccessOptions({ inherited }: Pick<ViewerAccessState, "inherited">): [ViewerAccessChoice, string][] {
  return [["inherit", inherited === "edit" ? "Default (can edit)" : "Default (can view)"], ["edit", "Can edit"], ["view", "Can view"]];
}
