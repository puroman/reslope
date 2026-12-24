import { recordedApi, type Call } from "./recorded-api";

type Subject = { type: "user" | "tenant" | "everyone"; id?: string };
type Binding = { id: string; subject: Subject; subjectName: string | null; roleId: string; revision: number; canEdit: boolean };
type Resource = { id: string; name: string; slug?: string };
const PEOPLE = [["ada", "Ada Berg"], ["ben", "Ben Cole"], ["cleo", "Cleo Diaz"]].map(([id, name]) => ({ id, display_name: name, email: `${id}@example.test` }));

/** An in-memory API for roles on sites and workspaces. It pages with `pageSize`. */
export function authorizationConsoleApi() {
  let bindings: Binding[], resources: Record<string, Resource[]>, pageSize: number;
  function restart() {
    pageSize = 50;
    resources = { site: [{ id: "s1", name: "Pricing and plans", slug: "pricing" }, { id: "s2", name: "Quarterly report", slug: "report" }], tenant: [{ id: "t1", name: "Sample Workspace" }] };
    bindings = [
      { id: "b1", subject: { type: "user", id: "ben" }, subjectName: "Ben Cole", roleId: "editor", revision: 1, canEdit: true },
      { id: "b2", subject: { type: "tenant", id: "t1" }, subjectName: "Sample Workspace", roleId: "viewer", revision: 1, canEdit: false },
    ];
  }
  function page<Row>(key: string, rows: Row[], { query }: Call): [number, unknown] {
    const start = Number(query.get("cursor") ?? 0), end = start + pageSize;
    return [200, { [key]: rows.slice(start, end), nextCursor: rows.length > end ? String(end) : null }];
  }
  function answer(call: Call): [number, unknown] {
    const { method, path, query, body, reason } = call, term = (query.get("q") ?? "").toLowerCase();
    const part = path.slice("/api/v1/authorization/".length), type = query.get("type") ?? "";
    if (part === "resources") return page("resources", resources[type].filter(row => row.name.toLowerCase().includes(term)), call);
    if (!reason) return [403, { error: "Reason required" }];
    if (part === "roles") return [200, { roles: (query.get("subjectType") === "everyone" ? ["viewer", "commenter"] : ["viewer", "commenter", "editor", "site-admin"]).map(id => ({ id })) }];
    if (part === "subjects") return page<object>("subjects", type === "tenant" ? [{ id: "t1", name: "Sample Workspace" }] : PEOPLE.filter(row => row.display_name.toLowerCase().includes(term)), call);
    if (part === "bindings" && method === "GET") return page("bindings", bindings, call);
    if (part === "bindings") {
      const { subject, roleId } = body as { subject: Subject; roleId: string };
      const subjectName = PEOPLE.find(({ id }) => id === subject.id)?.display_name ?? null;
      bindings = [...bindings, { id: `b${bindings.length + 1}`, subject, subjectName, roleId, revision: 1, canEdit: true }];
      return [200, bindings.at(-1)];
    }
    const found = bindings.find(({ id }) => `bindings/${id}` === part);
    if (!found || found.revision !== body!.expectedRevision) return [409, { error: "The authorization changed" }];
    bindings = method === "DELETE" ? bindings.filter(row => row !== found) : bindings.map(row => row === found ? { ...row, roleId: String(body!.roleId), revision: row.revision + 1 } : row);
    return [200, found];
  }
  return {
    ...recordedApi(answer, restart),
    setup(change: { bindings?: Binding[]; pageSize?: number }) {
      bindings = change.bindings ?? bindings;
      pageSize = change.pageSize ?? pageSize;
    },
    /** Someone else changes every grant, so the revisions on screen are out of date. */
    changeElsewhere() { bindings = bindings.map(row => ({ ...row, revision: row.revision + 1 })); },
  };
}
