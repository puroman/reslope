import type { CommentSettings } from "@reslope/contracts/discussions/contracts";
import type { SharingPolicy, SharingState, ViewerAccessState } from "@reslope/contracts/sharing-policy";

type Audience = SharingPolicy["audience"];
export type AccessAudience = Exclude<Audience, "public">;
export type SharingAction = "follow" | "stop" | "reset-passcode";
export type DocumentSharingState = SharingState & {
  viewerAccess?: ViewerAccessState;
  passcode?: string | null;
  organization?: { name: string; canSelect: boolean };
  links: number;
  members: number;
  canStop: boolean;
  follow: Pick<SharingState, "policy" | "source" | "sourceId" | "sourceName"> | null;
};

export type MainDiscussion = CommentSettings & { readerAccess: boolean };

/** The discussion is not open to every reader, so its owner also chooses who can comment. */
export function keepsDiscussion({ mainPolicy, readerAccess }: MainDiscussion) {
  return !readerAccess || mainPolicy === "members";
}

const isOpen = (audience: Audience) => audience === "anyone" || audience === "public";

/** "public" is open access that Discover also lists. The access menu shows both as "anyone". */
export function accessAudience({ audience }: Pick<SharingPolicy, "audience">): AccessAudience {
  return audience === "public" ? "anyone" : audience;
}
export function pendingAudience(current: SharingPolicy, audience: AccessAudience): SharingPolicy | null {
  return accessAudience(current) === audience ? null : { ...current, audience };
}
export function changeDiscovery(policy: SharingPolicy, listed: boolean): SharingPolicy {
  return isOpen(policy.audience) ? { ...policy, audience: listed ? "public" : "anyone" } : policy;
}
export function sharingChangeEffects(from: SharingPolicy, to: SharingPolicy) {
  return {
    publicAccess: isOpen(to.audience) && !isOpen(from.audience),
    unlist: from.audience === "public" && !isOpen(to.audience),
  };
}
export function followsScope({ source }: Pick<SharingState, "source">) {
  return source === "folder" || source === "all";
}
export function canStopSharing(data: DocumentSharingState) {
  return data.canStop && (data.policy.audience !== "private" || data.links + data.members > 0 || data.pending || followsScope(data));
}
