import { expect, it, vi } from "vitest";
import { resolveViewer } from "@/lib/authz";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { insertSiteWithVersion } from "@/lib/publication-service";
import type { Session, Site } from "@/lib/types";
import { resolveRole } from "./fixtures/authorization-role";
import { addCollaborator } from "./fixtures/legacy-identity";
import { visibilityDatabase, enableSignIn } from "./fixtures/visibility";

visibilityDatabase();
const artifact: Site = {
  id: "site_1", tenantId: "init", slug: "s1", title: "t", editToken: "legacy-token", currentVersionId: "ver_1",
  kind: "single", visibility: "public", createdAt: 1, updatedAt: 1,
  ownerId: null, anonOwnerId: null, deletedAt: null, purgedAt: null, takenDownAt: null, takenDownReason: null,
};
function authority(ownerId: string | null, userId?: string, headers: Record<string, string> = {}, id = artifact.id) {
  const expiry = Date.now() + 1_000_000;
  const session: Session | undefined = userId ? {
    id: "ses_1", userId, expiresAt: expiry, absoluteExpiresAt: expiry, createdAt: 1, ip: null, userAgent: null,
    oidcSid: null, revokedAt: null, lastSeenAt: null,
  } : undefined;
  const viewer = resolveViewer(new Request("https://x/api", { headers }), session);
  return resolveRole(viewer, { ...artifact, ownerId, id });
}

it.each([false, true])("rejects an account-tenant orphan's edit token with sign-in enabled %s", async enabled => {
  if (enabled) enableSignIn();
  expect(await authority(null, undefined, { "x-edit-token": artifact.editToken })).toBeNull();
});
it("rejects an orphan with no credential", async () => {
  expect(await authority(null)).toBeNull();
});
it("does not activate a matching account-tenant edit token when sign-in is configured later", async () => {
  const token = { "x-edit-token": artifact.editToken };
  expect(await authority(null, undefined, token)).toBeNull();
  enableSignIn();
  expect(await authority(null, undefined, token)).toBeNull();
});
it("requires an active account and membership even for the stored owner ID", async () => {
  expect(await authority("usr_a", "usr_a")).toBeNull();
});
it.each([
  ["different owner", "usr_a", "usr_b"],
  ["unrelated session", "usr_a", "usr_stranger"],
  ["unclaimed artifact", null, "usr_anyone"],
] as const)("sign-in alone grants no role for %s", async (_, owner, visitor) => {
  enableSignIn();
  expect(await authority(owner, visitor)).toBeNull();
});

it("recognizes an active owner", async () => {
  enableSignIn();
  const { id } = await upsertUser({ authProvider: "test", providerSubject: "owner" });
  expect(await authority(id, id)).toBe("owner");
});
it("assigns editor to an explicit collaborator", async () => {
  enableSignIn();
  const siteId = createId("site");
  await insertSiteWithVersion({ id: siteId, slug: "sc", kind: "single", title: "t", tenantId: "init", visibility: "public", editToken: "tk" },
    { siteId, id: createId("ver"), source: "upload", entry: "index.html", fileCount: 1, byteSize: 1 });
  const { id } = await upsertUser({ authProvider: "test", providerSubject: "c" });
  await addCollaborator(siteId, id, null);
  expect(await authority("usr_a", id, {}, siteId)).toBe("editor");
});
it("accepts the configured operator credential", async () => {
  enableSignIn();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "admin-tok");
  expect(await authority("usr_a", undefined, { authorization: "Bearer admin-tok" })).toBe("platform-admin");
});
