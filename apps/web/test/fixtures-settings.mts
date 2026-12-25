const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

const policy = { audience: "tenant", comments: true };
const tenantPolicy = { audience: "tenant", comments: true };

export function settingsBody(pathname: string, actor: string | undefined) {
  if (actor !== "member" && actor !== "admin") return undefined;
  const path = pathname.replace(/\/+$/, "");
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
  return undefined;
}
