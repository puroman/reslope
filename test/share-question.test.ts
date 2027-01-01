import { expect, it } from "vitest";
import type { SharePanelData } from "@reslope/contracts/share-panel";
import { AUDIENCE_LABELS, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { canStopSharing, type AccessAudience, type LinkState } from "@reslope/ui/sharing/share-model";
import { editsByLink, liftedByLink, losesAccess, question, type Ask } from "../packages/ui/sharing/share-question";
import { sharingRequest, unanswered } from "../packages/ui/sharing/sharing-request";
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
  for (const [from, to] of [["login", "private"], ["login", "tenant"], ["login", "passcode"], ["private", "passcode"], ["private", "tenant"]] as const) {
    const { text } = says({ kind: "audience", to }, link(from), { bindings, bindingCount: 1 });
    expect(text).toContain("Anyone can still open it, because the list of people includes everyone.");
    expect(text).not.toContain("loses access");
  }
  expect(says({ kind: "audience", to: "anyone" }, link("login"), { bindings, bindingCount: 1 }).text).not.toContain("still open it");
});

it("does not promise a loss while part of the list of people isn't loaded", () => {
  const partly = { bindings: [binding(PEOPLE[1], "viewer")], bindingCount: 51 };
  const caution = "If the list of people includes everyone, anyone can still open it.";
  expect(says({ kind: "audience", to: "private" }, link("login"), partly).text).toContain(caution);
  expect(says({ kind: "audience", to: "passcode" }, link("private"), partly).text).toContain(caution);
  expect(says({ kind: "audience", to: "anyone" }, link("login"), partly).text).not.toContain(caution);
  expect(says({ kind: "audience", to: "private" }, link("login"), { ...partly, bindingCount: 1 }).text).not.toContain(caution);
});

it("takes an answer that breaks off for no answer, and an empty one for an answer", async () => {
  const cut = async () => new Response(new ReadableStream({ start: body => body.error(new DOMException("Too late", "TimeoutError")) }));
  const error = await sharingRequest(cut as unknown as typeof fetch, "/x", { method: "PATCH" }).catch(error => error);
  expect(unanswered(error)).toBe(true);
  expect(await sharingRequest((async () => new Response(null, { status: 204 })) as unknown as typeof fetch, "/x", { method: "DELETE" })).toBeNull();
  const refused = await sharingRequest((async () => new Response("no", { status: 403 })) as unknown as typeof fetch, "/x").catch(error => error);
  expect(unanswered(refused)).toBe(false);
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
  expect(stop.text).toBe("Only you and administrators will be able to open “Plan”. "
    + "They lose access: Anyone with the link, Ben Cole, Dana Evans, and 2 more people or groups. "
    + "1 separate link stops working for good. It leaves the public list. Comments are turned off, but none are deleted.");
  const follows = (source: "folder" | "all") => says({ kind: "stop" }, link("tenant", { source, sourceName: source === "folder" ? "Launch" : null })).text;
  expect(follows("folder")).toContain("It stops following the collection “Launch”.");
  expect(follows("all")).toContain("It stops following the shared library.");
  expect(says({ kind: "stop" }, link("private"), { viewerId: "ben" }).text).toBe("Only the owner and administrators will be able to open “Plan”.");
});

it("says what restoring the default gives, with the right and the public list", () => {
  const follow = (name: SharingPolicy["audience"]) => ({ policy: { audience: name, comments: true }, source: "folder" as const, sourceId: "f1", sourceName: "Launch" });
  const open = says({ kind: "follow" }, link("private", { follow: follow("public") }));
  expect(open.text).toBe("“Plan” is then shared like its collection “Launch”, also when that changes. "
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

it("names those on the list whom the link lets edit although their own row does not", () => {
  const row = (roleId: "viewer" | "commenter" | "editor", opensMainLink = true, inheritedRole: "viewer" | "tenant-admin" | null = null) =>
    ({ ...binding(PEOPLE[1], roleId), access: { inheritedRole, opensMainLink } });
  const lifted = (name: SharingPolicy["audience"], effective: "edit" | "view", ...bindings: SharePanelData["bindings"]) =>
    liftedByLink(panelWith({ bindings }), link(name, { viewerAccess: viewers(effective) })).length;
  for (const name of ["tenant", "login"] as const) {
    expect(lifted(name, "edit", row("viewer"), row("commenter"), row("viewer", true, "viewer"))).toBe(3);
    expect(lifted(name, "view", row("viewer"))).toBe(0);
  }
  // A passcode never lets anyone edit, a closed link admits nobody, and an open one also admits accounts that may not edit.
  for (const name of ["passcode", "private", "anyone", "public"] as const) expect(lifted(name, "edit", row("viewer"))).toBe(0);
  // Someone outside the workspace, whom its link does not admit, and those who may edit anyway.
  expect(lifted("tenant", "edit", row("viewer", false), row("editor"), row("viewer", true, "tenant-admin"))).toBe(0);
  // A group is not a person.
  expect(lifted("tenant", "edit", { ...row("viewer"), subject: { type: "tenant" }, person: null, access: null })).toBe(0);
  // Without the right to change the link, nobody is told what it allows.
  expect(liftedByLink(panelWith({ bindings: [row("viewer")] }), null)).toEqual([]);
});
