import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describePermissions } from "@/lib/authz";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { mintSession } from "@/lib/session";
import { saveSiteViewerAccess } from "@/lib/sharing/viewer-access";
import { createSite } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { addCollaborator, setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";

isolatePostgres();
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "editor-rights-"));
  vi.stubEnv("RESLOPE_DATA_DIR", root);
});
afterEach(async () => {
  await drainAfterResponseWork();
  await closeDbForTests();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const origin = "https://station.example.test";
const publish = () => createSite({ mode: "paste", html: "<title>Transit</title><body>Opening times</body>" });
const account = (providerSubject: string) => upsertUser({ authProvider: "station", providerSubject });

async function signedIn(userId: string) {
  const login = new Request(origin, { headers: { "x-forwarded-proto": "https" } });
  const { cookie } = await mintSession(login, userId);
  return { cookie: cookie.split(";")[0] };
}

async function editorAccess(siteId: string) {
  const site = (await getSite(siteId))!;
  const url = new URL("/s/" + site.slug + "/edit", origin);
  return async (headers?: HeadersInit) => {
    const request = headers ? new Request(url, { headers }) : new Request(url);
    return (await describePermissions(request, site)).canEditContent;
  };
}

async function owned() {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://identity.example.test/oidc");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "schedule");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "test-value");
  const owner = await account("dispatcher");
  const { site } = await publish();
  await setSiteOwnerIfUnowned(site.id, owner.id);
  return { siteId: site.id, ownerId: owner.id };
}

describe("Opening the editor", () => {
  it("accepts the owner's session alone", async () => {
    const { siteId, ownerId } = await owned();
    const canEdit = await editorAccess(siteId);
    expect(await canEdit(await signedIn(ownerId))).toBe(true);
  });

  it("accepts a collaborator's session alone", async () => {
    const { siteId, ownerId } = await owned();
    const editor = await account("scheduler");
    await addCollaborator(siteId, editor.id, ownerId);
    const canEdit = await editorAccess(siteId);
    expect(await canEdit(await signedIn(editor.id))).toBe(true);
  });

  it("accepts just the anonymous site's original edit header", async () => {
    const { site } = await publish();
    const canEdit = await editorAccess(site.id);
    expect(await canEdit({ "x-edit-token": site.editToken })).toBe(true);
  });

  it("keeps the same owned page locked when a visitor retries with an incorrect token", async () => {
    const { siteId } = await owned();
    const canEdit = await editorAccess(siteId);
    expect(await canEdit()).toBe(false);
    expect(await canEdit({ "x-edit-token": "incorrect" })).toBe(false);
  });

  it("lets a signed-in visitor in only while viewers may edit", async () => {
    const { siteId } = await owned();
    const visitor = await account("commuter");
    const canEdit = await editorAccess(siteId);
    expect(await canEdit(await signedIn(visitor.id))).toBe(true);
    await saveSiteViewerAccess(rbacQuery, siteId, "view", null, 1);
    expect(await canEdit(await signedIn(visitor.id))).toBe(false);
  });
});

describe("Carrying the decision from the API to the screen", () => {
  const source = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const loader = source("src/lib/editor-page.ts");

  it("resolves the context before asking for a page", () => {
    const route = source("src/lib/application/editor-page.ts");
    expect(route).toMatch(/resolveEditorContext\(request, slug,[\s\S]*await editorPage\(context\)/);
  });

  it("checks content and revision access and exits before a storage read on denial", () => {
    const checks = [
      "await describePermissions(request, view.site, session)",
      "allowed = await canReadVersion(request, view.site, base.id, session)",
      'if (!allowed) return { mode: "denied"',
      "getStorage().read(",
    ];
    let last = 0;
    for (const check of checks) {
      const location = loader.indexOf(check);
      expect(location, check).toBeGreaterThan(last);
      last = location;
    }
  });

  it("requires the server flag in the editor props shared by single pages and folders", () => {
    expect(loader).toContain("canEdit: allowed");
    expect(source("packages/contracts/src/editor.ts")).toMatch(/^\s+canEdit: boolean;$/m);
    expect(source("apps/web/src/editor-page.tsx")).toContain("<Editor {...data.editor.source}");
    expect(source("packages/ui/editor/editor.tsx")).toContain("if (!canEdit) return (");
  });
});
