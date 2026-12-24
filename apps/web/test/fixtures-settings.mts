const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

const tenants = [
  { id: "init", name: "Sample Team", slug: "sample-team", disabledAt: null, role: "platform-admin", defaultUserCount: 190, siteCount: 3100 },
  { id: "design", name: "Design guild", slug: "design-guild", disabledAt: null, role: "platform-admin", defaultUserCount: 9, siteCount: 41 },
  { id: "contractors", name: "Contractors", slug: "contractors", disabledAt: null, role: "platform-admin", defaultUserCount: 3, siteCount: 12 },
  { id: "archive", name: "Archive 2024", slug: "archive-2024", disabledAt: NOW - 30 * DAY, role: "platform-admin", defaultUserCount: 0, siteCount: 6 },
  { id: "anonymous", name: "Anonymous", slug: "anonymous", disabledAt: null, role: "platform-admin", defaultUserCount: 0, siteCount: 37 },
];
const members = [
  { user_id: "u-ana", display_name: "Ana Ruiz", email: "ana@guild.example", role: "admin", disabled_at: null, is_default: 1, site_count: 9 },
  { user_id: "u-jae", display_name: "Jae Lee", email: "jae@team.example", role: "member", disabled_at: null, is_default: 0, site_count: 0 },
  { user_id: "u-mira", display_name: "Mira Chen", email: "mira@team.example", role: "member", disabled_at: null, is_default: 0, site_count: 2 },
];
const users = [
  { id: "u-sam", email: "sam@team.example", displayName: "Sam Kim", disabledAt: null, disabledReason: null, isAdmin: true, emailVerified: true, lastLoginAt: NOW - 60_000, tenantId: "init", byteTotal: 1.2 * 2 ** 30, siteCount: 21, memberships: [{ id: "init", name: "Sample Team" }] },
  { id: "u-jae", email: "jae@team.example", displayName: "Jae Lee", disabledAt: null, disabledReason: null, isAdmin: false, emailVerified: true, lastLoginAt: NOW - 2 * 3_600_000, tenantId: "init", byteTotal: 3.4 * 2 ** 30, siteCount: 48, memberships: [{ id: "init", name: "Sample Team" }] },
  { id: "u-ana", email: "ana@guild.example", displayName: "Ana Ruiz", disabledAt: null, disabledReason: null, isAdmin: false, emailVerified: true, lastLoginAt: NOW - DAY, tenantId: "design", byteTotal: 210 * 2 ** 20, siteCount: 9, memberships: [{ id: "design", name: "Design guild" }] },
  { id: "u-mira", email: "mira@team.example", displayName: "Mira Chen", disabledAt: null, disabledReason: null, isAdmin: false, emailVerified: false, lastLoginAt: NOW - 7 * DAY, tenantId: "init", byteTotal: 880 * 2 ** 20, siteCount: 17, memberships: [{ id: "init", name: "Sample Team" }] },
  { id: "u-old", email: "old@contractor.example", displayName: "Old Contractor", disabledAt: NOW - 90 * DAY, disabledReason: "Contract ended", isAdmin: false, emailVerified: true, lastLoginAt: NOW - 120 * DAY, tenantId: "contractors", byteTotal: 40 * 2 ** 20, siteCount: 3, memberships: [{ id: "contractors", name: "Contractors" }] },
];
const sites = [
  { id: "s1", slug: "q3-pricing", title: "Q3 pricing review", kind: "single", visibility: "tenant", updatedAt: NOW - 2 * 3_600_000, ownerId: "u-sam", ownerName: "Sam Kim", ownerEmail: "sam@team.example", versionCount: 4, byteTotal: 2.1 * 2 ** 20, takenDownAt: null, takenDownReason: null, deletedAt: null, purgedAt: null, anonymous: false },
  { id: "s2", slug: "onboarding-v2", title: "Onboarding flow v2", kind: "folder", visibility: "public", updatedAt: NOW - DAY, ownerId: "u-jae", ownerName: "Jae Lee", ownerEmail: "jae@team.example", versionCount: 7, byteTotal: 8.4 * 2 ** 20, takenDownAt: null, takenDownReason: null, deletedAt: null, purgedAt: null, anonymous: false },
  { id: "s3", slug: "untitled-anon", title: "(untitled)", kind: "single", visibility: "public", updatedAt: NOW - 8 * DAY, ownerId: null, ownerName: null, ownerEmail: null, versionCount: 1, byteTotal: 120 * 1024, takenDownAt: null, takenDownReason: null, deletedAt: null, purgedAt: null, anonymous: true },
  { id: "s4", slug: "leaked-page", title: "Leaked credentials page", kind: "single", visibility: "public", updatedAt: NOW - 34 * DAY, ownerId: "u-old", ownerName: "Old Contractor", ownerEmail: "old@contractor.example", versionCount: 2, byteTotal: 40 * 1024, takenDownAt: NOW - 33 * DAY, takenDownReason: "Phishing page reported by a user", deletedAt: null, purgedAt: null, anonymous: false },
];
const log = [
  { id: "l1", actorKind: "user", actorUserId: "u-sam", action: "site.take_down", targetKind: "site", targetId: "leaked-page", reason: "Phishing page reported by a user", ip: null, createdAt: NOW - 33 * DAY },
  { id: "l2", actorKind: "user", actorUserId: "u-sam", action: "user.disable", targetKind: "user", targetId: "u-old", reason: "Contract ended", ip: null, createdAt: NOW - 90 * DAY },
  { id: "l3", actorKind: "system", actorUserId: null, action: "maintenance.purge_deleted", targetKind: "system", targetId: "purge-deleted", reason: null, ip: null, createdAt: NOW - 3_600_000 },
  { id: "l4", actorKind: "user", actorUserId: "u-sam", action: "settings.update", targetKind: "system", targetId: "settings", reason: null, ip: null, createdAt: NOW - 5 * DAY },
];
const settings = [
  ["signInPolicy", "enum", ["open", "restricted"], "restricted", "console", "open", "RESLOPE_SIGN_IN_POLICY"],
  ["signInDomains", "list", undefined, "partner.example", "console", "", "RESLOPE_SIGN_IN_DOMAINS"],
  ["signInEmails", "list", undefined, "vendor@partner.example,auditor@partner.example", "environment", "", "RESLOPE_SIGN_IN_EMAILS"],
  ["createPolicy", "enum", ["open", "login", "token"], "login", "environment", "login", "RESLOPE_CREATE_POLICY"],
  ["defaultVisibility", "enum", ["public", "unlisted", "private"], "private", "environment", "private", "RESLOPE_DEFAULT_VISIBILITY"],
  ["anonymousSites", "enum", ["full", "read-only"], "read-only", "environment", "read-only", "RESLOPE_ANONYMOUS_SITES"],
  ["anonSiteTtlDays", "int", undefined, 30, "environment", 30, "RESLOPE_ANON_SITE_TTL_DAYS"],
  ["notificationRetentionDays", "int", undefined, 90, "environment", 90, "RESLOPE_NOTIFICATION_RETENTION_DAYS"],
  ["auditRetentionDays", "int", undefined, 0, "environment", 0, "RESLOPE_AUDIT_RETENTION_DAYS"],
  ["quotaSitesPerUser", "int", undefined, 0, "environment", 0, "RESLOPE_QUOTA_SITES_PER_USER"],
  ["quotaBytesPerUser", "int", undefined, 5 * 2 ** 30, "console", 0, "RESLOPE_QUOTA_BYTES_PER_USER"],
  ["quotaSitesPerAnon", "int", undefined, 5, "environment", 5, "RESLOPE_QUOTA_SITES_PER_ANON"],
  ["quotaBytesPerAnon", "int", undefined, 52_428_800, "environment", 52_428_800, "RESLOPE_QUOTA_BYTES_PER_ANON"],
  ["oauthClientHosts", "list", undefined, "", "environment", "", "RESLOPE_OAUTH_CLIENT_HOSTS"],
  ["oauthDcr", "enum", ["on", "off"], "on", "environment", "on", "RESLOPE_OAUTH_DCR"],
  ["oauthAppSchemes", "list", undefined, "windsurf, zed", "console", "", "RESLOPE_OAUTH_APP_SCHEMES"],
].map(([key, kind, options, value, source, envValue, env]) => ({
  key, kind, ...(options ? { options } : {}), value, source, envValue, env, updatedAt: source === "console" ? NOW - 5 * DAY : null,
}));
const roles = ["viewer", "commenter", "editor", "site-admin", "tenant-admin"];
const bindings = [
  { id: "b1", subject: { type: "user", id: "u-ana" }, subjectName: "Ana Ruiz", roleId: "tenant-admin", revision: 1, canEdit: true },
  { id: "b2", subject: { type: "tenant" }, subjectName: null, roleId: "editor", revision: 1, canEdit: true },
  { id: "b3", subject: { type: "everyone" }, subjectName: null, roleId: "viewer", revision: 1, canEdit: true },
];
const policy = { audience: "tenant", comments: true };
const tenantPolicy = { audience: "tenant", comments: true };

export function settingsBody(pathname: string, url: URL, actor: string | undefined) {
  if (actor !== "member" && actor !== "admin") return undefined;
  const admin = actor === "admin";
  const path = pathname.replace(/\/+$/, "");
  if (path === "/api/v1/tenants") return { tenants: admin ? tenants : tenants.filter(t => t.id === "init").map(t => ({ ...t, role: "member" })) };
  const tenantRoute = /^\/api\/v1\/tenants\/([^/]+)\/(members|sharing-defaults|viewer-access)$/.exec(path);
  if (tenantRoute?.[2] === "members") return { members };
  if (tenantRoute?.[2] === "viewer-access") return { choice: "inherit", effective: "edit", inherited: "edit", source: "installation" };
  if (tenantRoute?.[2] === "sharing-defaults") return { policy, tenantPolicy, inherited: false };
  if (path === "/api/v1/me/sharing/preferences") {
    return { defaultTenant: { id: "init", name: "Sample Team", disabledAt: null }, policy, tenantPolicy, inherited: true };
  }
  if (path === "/api/v1/me/adopt") return { sites: [{ id: "site_a", slug: "a", title: "Competitor pricing" }, { id: "site_b", slug: "b", title: "Launch notes" }, { id: "site_c", slug: "c", title: "Scratch" }] };
  if (path === "/api/v1/me/tokens") {
    return { tokens: [
      { id: "t1", name: "Laptop CLI", createdAt: NOW - 34 * DAY, lastUsedAt: NOW - DAY },
      { id: "t2", name: "CI · docs site", createdAt: NOW - 53 * DAY, lastUsedAt: null },
    ] };
  }
  if (path === "/api/v1/me/connections") {
    return { connections: [
      { id: "c1", clientId: "claude-code", clientName: "Claude Code", clientHost: null, scope: "artifacts:read artifacts:write", connectedAt: NOW - 24 * DAY, lastUsedAt: NOW - DAY },
      { id: "c2", clientId: "cursor", clientName: "Cursor", clientHost: "cursor.example", scope: "artifacts:read", connectedAt: NOW - 37 * DAY, lastUsedAt: null },
    ] };
  }
  if (path === "/api/v1/uploads/jobs") {
    return { jobs: [
      { versionId: "ver_7f3a1c", title: "site-export.zip", targetSlug: null, status: "failed", stage: "extracting", processedFiles: 0, totalFiles: null, attempts: 1, retryable: false, error: "Too many files", expiresAt: NOW + DAY },
      { versionId: "ver_91bd02", title: "dist.zip", targetSlug: null, status: "processing", stage: "processing", processedFiles: 48, totalFiles: 120, attempts: 1, retryable: true, expiresAt: NOW + 2 * DAY },
      { versionId: "ver_c4e5f6", title: "handbook.pdf", targetSlug: null, status: "completed", stage: "completed", processedFiles: 1, totalFiles: 1, attempts: 1, retryable: false, result: { slug: "handbook" }, expiresAt: NOW + DAY },
    ] };
  }
  if (path === "/api/v1/authorization/resources") {
    return { resources: url.searchParams.get("type") === "tenant"
      ? [{ id: "design", name: "Design guild" }, { id: "init", name: "Sample Team" }]
      : [{ id: "s1", name: "Q3 pricing review", slug: "q3-pricing" }, { id: "s2", name: "Onboarding flow v2", slug: "onboarding-v2" }], nextCursor: null };
  }
  if (path === "/api/v1/authorization/bindings") return { bindings, nextCursor: null };
  if (path === "/api/v1/authorization/roles") return { roles: roles.map(id => ({ id })) };
  if (path === "/api/v1/authorization/subjects") {
    return { subjects: [{ id: "u-jae", display_name: "Jae Lee", email: "jae@team.example" }, { id: "u-mira", display_name: "Mira Chen", email: "mira@team.example" }], nextCursor: null };
  }
  if (!admin || !path.startsWith("/api/v1/admin/")) return undefined;
  if (path === "/api/v1/admin/overview") {
    return {
      overview: { users: 214, disabledUsers: 6, sites: 3482, anonymousSites: 37, takenDownSites: 12, deletedSites: 9, byteTotal: 41.2 * 2 ** 30 },
      runtime: { lines: ["Version 0.5.0 (163848e)", "Database: PostgreSQL 18", "Storage: S3 (artifacts-prod)", "Document conversion: Gotenberg"], warnings: ["Document conversion is not configured: Office files are stored but not previewed until RESLOPE_GOTENBERG_URL is set."] },
      recent: log.slice(0, 3),
    };
  }
  if (path === "/api/v1/admin/users") return { users, total: 214, quota: { sites: 100, bytes: 5 * 2 ** 30 } };
  if (path === "/api/v1/admin/artifacts") return { sites, total: 3482 };
  if (path === "/api/v1/admin/settings") return { settings };
  if (path === "/api/v1/admin/log") return { entries: log };
  if (path === "/api/v1/admin/preview-key") return { revision: "r1", updatedAt: NOW - 20 * DAY };
  if (path === "/api/v1/admin/tag-groups") return { groups: [{ name: "project", label: "Project" }, { name: "type", label: "Type" }] };
  if (path === "/api/v1/admin/tenants/availability") return { slug: url.searchParams.get("slug"), available: true };
  return undefined;
}
