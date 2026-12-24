import { recordedApi, type Call } from "./recorded-api";

type Member = { user_id: string; display_name: string | null; email: string | null; role: string; disabled_at: number | null; is_default: boolean; site_count: number };
type Organisation = { id: string; name: string; slug: string; disabledAt: number | null; role: string; defaultUserCount?: number; siteCount?: number };

const person = (name: string, change: Partial<Member> = {}): Member => ({
  user_id: `u-${name.toLowerCase()}`, display_name: name, email: `${name.toLowerCase()}@team.example`, role: "member",
  disabled_at: null, is_default: false, site_count: 0, ...change,
});
const policy = { audience: "tenant", comments: true };

/** In-memory organisations and one member list for all of them, with the server's answers and none of its checks. */
export function organisationsApi() {
  let organisations: Organisation[], members: Member[];
  function restart() {
    organisations = [
      { id: "anonymous", name: "Anonymous", slug: "anonymous", disabledAt: null, role: "platform-admin", defaultUserCount: 0, siteCount: 37 },
      { id: "archive", name: "Archive 2024", slug: "archive-2024", disabledAt: 1, role: "platform-admin", defaultUserCount: 0, siteCount: 6 },
      { id: "design", name: "Design guild", slug: "design-guild", disabledAt: null, role: "platform-admin", defaultUserCount: 9, siteCount: 41 },
      { id: "init", name: "Sample Team", slug: "sample-team", disabledAt: null, role: "platform-admin", defaultUserCount: 190, siteCount: 3100 },
    ];
    members = [
      person("Ana", { role: "admin", is_default: true, site_count: 9 }), person("Jae"), person("Mira", { site_count: 2 }),
      person("Noor", { is_default: true }), person("Omar", { role: "admin", disabled_at: 1 }),
    ];
  }
  function users() {
    return members.map(member => ({ id: member.user_id, email: member.email, displayName: member.display_name, disabledAt: member.disabled_at,
      disabledReason: member.disabled_at ? "Contract ended" : null, isAdmin: false, emailVerified: true, lastLoginAt: null, byteTotal: 2048,
      siteCount: member.site_count, tenantId: member.is_default ? "design" : "init", memberships: [{ id: "init", name: "Sample Team" }, { id: "design", name: "Design guild" }] }));
  }
  function answer({ method, path, query, body }: Call): [number, unknown] {
    const [, , , area, id, part] = path.split("/");
    if (path === "/api/v1/admin/tenants/availability") {
      const slug = query.get("slug")!;
      return [200, { slug, available: !organisations.some(row => row.slug === slug) }];
    }
    if (path === "/api/v1/admin/users") return [200, { users: users(), total: members.length, quota: { sites: 0, bytes: 0 } }];
    if (area !== "tenants") return [200, { ok: true }];
    if (part === "viewer-access") return [200, { choice: body?.viewerAccess ?? "inherit", effective: "edit", inherited: "edit", source: "installation" }];
    if (part === "sharing-defaults") return [200, { policy, tenantPolicy: policy, inherited: false }];
    if (part === "members" && method === "PUT") {
      const member = members.find(row => body!.email ? row.email === body!.email : row.user_id === body!.userId)
        ?? person(String(body!.email).split("@")[0].replace(/^./, letter => letter.toUpperCase()));
      const others = members.filter(row => row !== member);
      members = body!.role === null ? others : [...others, { ...member, role: String(body!.role) }].sort((a, b) => a.user_id.localeCompare(b.user_id));
      return [200, { ok: true }];
    }
    if (part === "members") return [200, { members }];
    if (method === "POST") {
      if (organisations.some(row => row.slug === body!.slug)) return [409, { error: "A workspace already uses that slug" }];
      organisations = [...organisations, { id: String(body!.slug), name: String(body!.name), slug: String(body!.slug), disabledAt: null, role: "platform-admin" }];
      return [201, { id: body!.slug, slug: body!.slug }];
    }
    if (method === "PATCH") {
      organisations = organisations.map(row => row.id !== id ? row
        : { ...row, name: String(body!.name ?? row.name), disabledAt: body!.disabled === undefined ? row.disabledAt : body!.disabled ? 1 : null });
      return [200, { ok: true }];
    }
    return [200, { tenants: organisations }];
  }
  return {
    ...recordedApi(answer, restart),
    /** What the signed-in person may see and do. Without counts, as the server sends it to anyone but a platform administrator. */
    roles(roles: Record<string, string>) {
      organisations = organisations.filter(row => roles[row.id]).map(({ id, name, slug, disabledAt }) => ({ id, name, slug, disabledAt, role: roles[id] }));
    },
    people(names: string[], change: Partial<Member> = {}) { members = [members[0], ...names.map(name => person(name, change))]; },
    member: (name: string) => members.find(row => row.display_name === name),
    remove(name: string) { members = members.filter(row => row.display_name !== name); },
  };
}
