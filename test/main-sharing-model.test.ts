import { expect, it } from "vitest";
import {
  accessAudience, canStopSharing, changeDiscovery, keepsDiscussion, pendingAudience, sharingChangeEffects, type DocumentSharingState,
} from "@reslope/ui/sharing/main-sharing-model";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";

const policy = (audience: SharingPolicy["audience"], comments = true): SharingPolicy => ({ audience, comments });
const effects = (from: SharingPolicy["audience"], to: SharingPolicy["audience"]) => sharingChangeEffects(policy(from), policy(to));

it("shows a listed artifact as open to anyone without changing its policy", () => {
  expect(accessAudience(policy("public"))).toBe("anyone");
  expect(pendingAudience(policy("public"), "anyone")).toBeNull();
  expect(pendingAudience(policy("public"), "tenant")).toEqual(policy("tenant"));
});

it("lists only artifacts that anyone can open", () => {
  expect(changeDiscovery(policy("anyone", false), true)).toEqual(policy("public", false));
  expect(changeDiscovery(policy("public", false), false)).toEqual(policy("anyone", false));
  for (const closed of ["private", "tenant", "login", "passcode"] as const)
    expect(changeDiscovery(policy(closed), true)).toEqual(policy(closed));
});

it("offers a choice of commenters unless every reader may read the discussion", () => {
  const offered = (readerAccess: boolean) => (["login", "members", "off"] as const).filter(mainPolicy => keepsDiscussion({ mainPolicy, readerAccess }));
  expect(offered(false)).toEqual(["login", "members", "off"]);
  expect(offered(true)).toEqual(["members"]);
});

it("warns when access opens to anyone and when a listing is lost", () => {
  for (const closed of ["private", "tenant", "login", "passcode"] as const) {
    expect(effects(closed, "anyone")).toEqual({ publicAccess: true, unlist: false });
    expect(effects(closed, "public")).toEqual({ publicAccess: true, unlist: false });
    expect(effects("public", closed)).toEqual({ publicAccess: false, unlist: true });
    expect(effects("anyone", closed)).toEqual({ publicAccess: false, unlist: false });
  }
  expect(effects("anyone", "public")).toEqual({ publicAccess: false, unlist: false });
  expect(effects("public", "anyone")).toEqual({ publicAccess: false, unlist: false });
});

it("offers to close sharing only while something is shared", () => {
  const closed: DocumentSharingState = { policy: policy("private"), source: "manual", sourceId: null, sourceName: null,
    revision: 1, pending: false, links: 0, members: 0, canStop: true, follow: null };
  expect(canStopSharing(closed)).toBe(false);
  for (const shared of [{ policy: policy("login") }, { links: 1 }, { members: 1 }, { pending: true }, { source: "folder" }, { source: "all" }] as const) {
    expect(canStopSharing({ ...closed, ...shared })).toBe(true);
    expect(canStopSharing({ ...closed, ...shared, canStop: false })).toBe(false);
  }
});
