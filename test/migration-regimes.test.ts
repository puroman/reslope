import { afterEach, expect, it, vi } from "vitest";
import { resolveViewer } from "@/lib/authz";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSiteBySlug } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { insertSiteWithVersion } from "@/lib/publication-service";
import { resolveRole } from "./fixtures/authorization-role";
import { setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";

afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

function enableLogin() {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://identity.example/oidc");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "reader");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "sample");
}

async function publish(anonOwnerId?: string) {
  const id = createId("site"), slug = id.replace("_", "-");
  await insertSiteWithVersion(
    { id, slug, anonOwnerId, visibility: "public", kind: "single", title: "Trail", editToken: "paper-map" },
    { id: createId("ver"), siteId: id, source: "upload", entry: "index.html", fileCount: 1, byteSize: 1 },
  );
  const site = (await getSiteBySlug(slug))!;
  const viewer = (token?: string, browser?: string) => {
    const headers = new Headers();
    if (browser) headers.set("cookie", "__Host-reslope_anon=" + browser);
    if (token) headers.set("x-edit-token", token);
    return resolveViewer(new Request("https://x/api", { headers }));
  };
  return { site, viewer };
}

it("keeps a pre-login management credential valid when login becomes available", async () => {
  const { site, viewer } = await publish();
  expect(site.anonOwnerId).toBeNull();
  expect(site).not.toHaveProperty("claimToken");
  const creator = viewer(site.editToken, "anon_A");
  expect(await resolveRole(creator, site)).toBe("owner");
  enableLogin();
  expect(await resolveRole(creator, site)).toBe("owner");
});

it.each(["cookie", "token", "token in a different browser"])("allows management by %s without assigning an account", async proof => {
  const { site, viewer } = await publish("anon_A");
  enableLogin();
  const browser = proof === "cookie" ? "anon_A" : proof === "token" ? undefined : "anon_B";
  expect(await resolveRole(viewer(proof === "cookie" ? undefined : site.editToken, browser), site)).toBe("owner");
  expect((await getSiteBySlug(site.slug))?.ownerId).toBeNull();
});

it("denies an incorrect legacy credential", async () => {
  const { site, viewer } = await publish();
  enableLogin();
  expect(await resolveRole(viewer(site.editToken), site)).toBe("owner");
  expect(await resolveRole(viewer("wrong"), site)).toBeNull();
});

it("retires token-only access when an account claims the publication", async () => {
  const { site, viewer } = await publish();
  enableLogin();
  const holder = viewer(site.editToken);
  expect(await resolveRole(holder, site)).toBe("owner");
  const account = await upsertUser({ authProvider: "test", providerSubject: createId("member") });
  expect(await setSiteOwnerIfUnowned(site.id, account.id)).toBe(true);
  expect(await resolveRole(holder, (await getSiteBySlug(site.slug))!)).toBeNull();
});
