import { isDeepStrictEqual } from "node:util";
import type { ShareAccess, ShareBinding, SharePanelData, SharePerson, ShareRole } from "@reslope/contracts/share-panel";
import type { LinkState } from "@reslope/ui/sharing/share-model";
import { recordedApi, type Call } from "./recorded-api";

const person = (id: string, name: string): SharePerson => ({ id, name, email: `${id}@example.test`, avatarUrl: null });
export const PEOPLE = [person("ada", "Ada Berg"), person("ben", "Ben Cole"), person("cleo", "Cleo Diaz"), person("dana", "Dana Evans")];
export const binding = (who: SharePerson, roleId: ShareRole, revision = 1): ShareBinding => ({ id: `grant-${who.id}`, roleId, revision, canEdit: true,
  subject: { type: "user", id: who.id }, subjectName: who.name, person: who, access: null });

const PAGE = 3;

/** An in-memory sharing API for one artifact owned by Ada. Tests can hold, refuse and inspect its calls. */
export function sharingApi() {
  let panel: SharePanelData, main: LinkState, features: string[] | undefined, title: string | null;
  function reset() {
    features = ["sharing-confirmation"];
    title = "Pricing and plans";
    main = { policy: { audience: "tenant", comments: true }, source: "manual", sourceId: null, sourceName: null, revision: 1, pending: false,
      passcode: null, organization: { name: "Sample Workspace", canSelect: true }, links: 1, members: 2, canStop: true,
      follow: { policy: { audience: "public", comments: true }, source: "folder", sourceId: "f1", sourceName: "Launch" } };
    panel = { siteId: "site", viewerId: "ada", owner: PEOPLE[0], visibility: "private", audience: "tenant",
      canManageSharing: true, canManageMembers: true, canManageAdmins: true, canReadAudit: true, requiresManagementReason: false,
      bindings: [binding(PEOPLE[1], "editor"), binding(PEOPLE[2], "viewer")], bindingCount: 2, nextCursor: null };
  }
  const access = (id: string): ShareAccess => ({ inheritedRole: id === "cleo" ? "tenant-admin" : null, opensMainLink: panel.audience !== "private" && panel.audience !== "passcode" });

  function answer({ method, path, query, body, reason }: Call): [number, unknown] {
    const allowed = !panel.requiresManagementReason || Boolean(reason);
    if (path === "/api/v1/instance") return [200, { features }];
    // An older server knows neither field.
    if (!features && (body?.expectedFollow || (method === "PUT" && path.endsWith("/sharing") && body?.expectedRevision))) return [400, { error: "Unrecognized key" }];
    if (path === "/api/v1/authorization/bindings") {
      const { subject, roleId } = body as { subject: { id: string }; roleId: ShareRole };
      const added = binding(PEOPLE.find(row => row.id === subject.id)!, roleId);
      panel.bindings.push(added);
      return [200, added];
    }
    if (path.startsWith("/api/v1/authorization/bindings/")) {
      const index = panel.bindings.findIndex(row => row.id === decodeURIComponent(path.split("/").at(-1)!));
      if (index < 0 || panel.bindings[index].revision !== body!.expectedRevision) return [409, { error: "Access changed" }];
      if (method === "DELETE") return [200, panel.bindings.splice(index, 1)[0]];
      panel.bindings[index] = { ...panel.bindings[index], roleId: body!.roleId as ShareRole, revision: panel.bindings[index].revision + 1 };
      return [200, panel.bindings[index]];
    }
    const resource = path.split("/")[5];
    if (title === null) return [404, { error: "site not found" }];
    if (!resource && query.get("view") === "metadata") return [200, { title, version: { id: "v1" } }];
    if (resource === "main-sharing") {
      if (!allowed) return [403, { error: "Reason required" }];
      if (method === "GET") return [200, main];
      if (body!.expectedRevision !== main.revision) return [409, { error: "Sharing changed" }];
      const { policy: followed, source, sourceId } = main.follow!;
      if (body!.expectedFollow && !isDeepStrictEqual(body!.expectedFollow, { policy: followed, source, sourceId })) return [409, { error: "Sharing changed" }];
      const policy = body!.action === "custom" ? body!.policy as LinkState["policy"]
        : body!.action === "stop" ? { audience: "private" as const, comments: false }
          : body!.action === "follow" ? main.follow!.policy : main.policy;
      if (body!.action === "stop") { panel.bindings = []; main.links = main.members = 0; }
      main = { ...main, policy, source: body!.action === "follow" ? main.follow!.source : "manual", revision: main.revision + 1, passcode: policy.audience === "passcode" ? `code-${main.revision}` : null };
      panel.audience = policy.audience;
      return [200, { policy, source: main.source, sourceId: null, sourceName: null, revision: main.revision, pending: false, passcode: main.passcode }];
    }
    if (resource === "sharing") {
      if (method === "PUT" && main.viewerAccess) {
        if (body!.expectedRevision !== undefined && body!.expectedRevision !== main.revision) return [409, { error: "Sharing changed" }];
        main.revision++;
        const choice = body!.viewerAccess as typeof main.viewerAccess.choice;
        main.viewerAccess = { ...main.viewerAccess, choice, effective: choice === "inherit" ? main.viewerAccess.inherited : choice };
        return [200, { viewerAccess: main.viewerAccess }];
      }
      const term = query.get("q")?.toLowerCase();
      if (term !== undefined) return [200, { members: PEOPLE.filter(row => row.name!.toLowerCase().includes(term)).map(row => ({
        person: row, binding: panel.bindings.find(item => item.subject.id === row.id) ?? null, access: access(row.id) })) }];
      const from = Number(query.get("cursor") ?? 0), rest = panel.bindings.length - from - PAGE;
      return [200, { ...panel, bindings: panel.bindings.slice(from, from + PAGE).map(row => ({ ...row, access: access(row.subject.id!) })), bindingCount: panel.bindings.length,
        nextCursor: rest > 0 ? String(from + PAGE) : null,
        canManageSharing: panel.canManageSharing && allowed, canManageMembers: panel.canManageMembers && allowed }];
    }
    return [404, {}];
  }

  const { calls, writes, refuse, hold, handle, reset: start } = recordedApi(answer, reset);
  return {
    calls, writes, refuse, hold, handle, reset: start,
    main: () => main,
    /** Someone gives the artifact another title, or deletes it with null. */
    rename: (next: string | null) => { title = next; },
    setup(change: { panel?: Partial<SharePanelData>; main?: Partial<LinkState>; oldServer?: boolean }) {
      if (change.oldServer) features = undefined;
      Object.assign(panel, change.panel);
      Object.assign(main, change.main);
    },
  };
}
