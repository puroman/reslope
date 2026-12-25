import { expect, it } from "vitest";
import type { SharePanelData } from "@reslope/contracts/share-panel";
import { AUDIENCE_LABELS, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { canStopSharing, type AccessAudience, type LinkState } from "@reslope/ui/sharing/share-model";
import { editsByLink, losesAccess, question, type Ask } from "../packages/ui/sharing/share-question";
import { binding, PEOPLE } from "./fixtures/sharing-api";

const t = (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
const audience = { label: (name: SharingPolicy["audience"]) => AUDIENCE_LABELS[name], hint: () => "", people: (name: AccessAudience) => `<${name}>`, editors: (name: AccessAudience) => `<${name} editors>`,
  subject: ({ subjectName }: { subjectName: string | null }) => subjectName ?? "" };
const viewers = (effective: "edit" | "view") => ({ choice: effective, inherited: "view", effective, source: "artifact" }) as const;
const link = (name: SharingPolicy["audience"], more: Partial<LinkState> = {}): LinkState => ({ policy: { audience: name, comments: false }, source: "manual",
  sourceId: null, sourceName: null, revision: 1, pending: false, links: 0, members: 0, canStop: true, follow: null, ...more });
function panelWith(change: Partial<SharePanelData>): SharePanelData {
  return { siteId: "site", viewerId: "ada", owner: PEOPLE[0], visibility: "private", audience: "tenant", canManageSharing: true, canManageMembers: true,
    canManageAdmins: true, canReadAudit: true, requiresManagementReason: false, bindings: [], bindingCount: 0, nextCursor: null, ...change };
}
const says =  (ask: Ask, state: LinkState, panel: Partial<SharePanelData> = {}) => question(ask, { panel: panelWith(panel), link: state }, "Plan", { t, locale: "en", audience });

const all = ["private", "tenant", "login", "passcode", "anyone"] as const;

it("knows every change after which someone can no longer open the link", () => {
  const losing = all.flatMap(from => all.filter(to => losesAccess(from, to)).map(to => `${from} ${to}`));
  expect(losing).toEqual(["tenant private", "tenant passcode", "login private", "login tenant", "login passcode",
    "passcode private", "passcode tenant", "passcode login", "anyone private", "anyone tenant", "anyone login", "anyone passcode"]);
});

it("names the artifact and the right before the link opens to more people", () => {
  for (const to of ["tenant", "login", "passcode", "anyone"] as const) {
    expect(says({ kind: "audience", to }, link("private")).heading).toBe(`Let <${to}> view “Plan”?`);
    const editing = says({ kind: "audience", to }, link("private", { viewerAccess: viewers("edit") }));
    // A passcode never lets anyone edit, and with an open link only accounts can.
    expect(editing.heading).toBe(to === "anyone" ? "Let <anyone> view “Plan”, and <anyone editors> edit it?"
      : `Let <${to}> ${to === "passcode" ? "view" : "edit"} “Plan”?`);
  }
  expect(says({ kind: "audience", to: "login" }, link("tenant")).text).toBe("Now: Members of this workspace. After: Signed-in users.");
});

it("says who loses access when the link becomes narrower, and what stays open", () => {
  const shut = says({ kind: "audience", to: "private" }, link("public", { links: 2 }));
  expect(shut.heading).toBe("Make “Plan” private?");
  expect(shut.text).toBe("Now: Anyone with the link. After: Private. Everyone who uses the link loses access, except people and groups on the list. It leaves the public list. 2 separate links keep working.");
  expect(says({ kind: "audience", to: "tenant" }, link("login")).text).toContain("Everyone else who uses the link loses access, except people and groups on the list.");
  const editing = link("tenant", { viewerAccess: viewers("edit") });
  expect(says({ kind: "audience", to: "private" }, editing).text).toContain("The link then lets nobody edit “Plan”.");
  expect(says({ kind: "audience", to: "login" }, editing).text).not.toContain("nobody edit");
});

it("promises no loss while the list of people includes everyone", () => {
  const bindings = [{ ...binding(PEOPLE[1], "viewer"), subject: { type: "everyone" as const }, person: null }];
  for (const to of ["private", "tenant", "passcode"] as const) {
    const { text } = says({ kind: "audience", to }, link("login"), { bindings, bindingCount: 1 });
    expect(text).toContain("Anyone can still open it, because the list of people includes everyone.");
    expect(text).not.toContain("loses access");
  }
});

it("says before leaving a level that it can't be chosen again", () => {
  const once = link("tenant", { organization: { name: "", canSelect: false }, follow: { policy: { audience: "tenant", comments: true }, source: "all", sourceId: "s", sourceName: null } });
  const warning = "You can't choose “Members of this workspace” here again.";
  expect(says({ kind: "audience", to: "private" }, once).text).toContain(warning);
  expect(says({ kind: "stop" }, once).text).toContain(warning);
  expect(says({ kind: "follow" }, once).text).not.toContain(warning);
  expect(says({ kind: "audience", to: "private" }, link("tenant", { organization: { name: "", canSelect: true } })).text).not.toContain(warning);
});

it("says who will be able to edit through the link", () => {
  expect(says({ kind: "viewers", to: "edit" }, link("tenant")).heading).toBe("Let <tenant editors> edit “Plan”?");
  expect(says({ kind: "viewers", to: "edit" }, link("anyone")).heading).toBe("Let <anyone editors> edit “Plan”?");
  expect(says({ kind: "viewers", to: "view" }, link("tenant")).text).toBe("The link then lets nobody edit “Plan”. People and groups on the list keep their roles.");
  expect(all.filter(name => editsByLink(name, { viewerAccess: viewers("edit") }))).toEqual(["tenant", "login", "anyone"]);
  expect(all.filter(name => editsByLink(name, { viewerAccess: viewers("view") }))).toEqual([]);
});

it("lists everyone who loses access when all sharing stops, but not those who keep it", () => {
  const [, ben, cleo, dana] = PEOPLE;
  const bindings = [binding(ben, "editor"), { ...binding(cleo, "viewer"), access: { inheritedRole: "tenant-admin" as const, opensMainLink: true } },
    { ...binding(dana, "viewer"), access: { inheritedRole: "viewer" as const, opensMainLink: true } }];
  const stop = says({ kind: "stop" }, link("anyone", { links: 1, policy: { audience: "public", comments: true } }), { bindings, bindingCount: 5 });
  expect(stop.danger).toBe(true);
  expect(stop.text).toBe("Only you and workspace administrators will be able to open “Plan”. "
    + "They lose access: Anyone with the link, Ben Cole, Dana Evans, and 2 more people or groups. "
    + "1 separate link stops working for good. It leaves the public list. Comments are turned off, but none are deleted.");
  const follows = (source: "folder" | "all") => says({ kind: "stop" }, link("tenant", { source, sourceName: source === "folder" ? "Launch" : null })).text;
  expect(follows("folder")).toContain("It stops following the folder “Launch”.");
  expect(follows("all")).toContain("It stops following the shared library.");
  expect(says({ kind: "stop" }, link("private"), { viewerId: "ben" }).text).toBe("Only the owner and workspace administrators will be able to open “Plan”.");
});

it("says what restoring the default gives, with the right and the public list", () => {
  const follow = (name: SharingPolicy["audience"]) => ({ policy: { audience: name, comments: true }, source: "folder" as const, sourceId: "f1", sourceName: "Launch" });
  const open = says({ kind: "follow" }, link("private", { follow: follow("public") }));
  expect(open.text).toBe("“Plan” is then shared like its folder “Launch”, also when that changes. "
    + "Now: Private. After: Anyone with the link. It also appears in the public list. People and groups on the list keep their access. Comments are on.");
  const editing = says({ kind: "follow" }, link("login", { follow: follow("tenant"), viewerAccess: viewers("edit") }));
  expect(editing.text).toContain("Everyone else who uses the link loses access, except people and groups on the list. It can be edited by <tenant editors>.");
});

it("offers to stop sharing only while something is shared", () => {
  expect(canStopSharing(link("private"))).toBe(false);
  for (const shared of [{ policy: { audience: "login", comments: true } }, { links: 1 }, { members: 1 }, { pending: true }, { source: "folder" }, { source: "all" }] as const) {
    expect(canStopSharing(link("private", shared))).toBe(true);
    expect(canStopSharing(link("private", { ...shared, canStop: false }))).toBe(false);
  }
});
