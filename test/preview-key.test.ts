import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { PREVIEW_KEY_SEP, PREVIEW_KEY_TTL_MS, previewBaseHref, readScopedPreviewKey, splitSlugKey } from "@/lib/preview-key";
import type { Site } from "@/lib/types";
import { createSite } from "@/lib/sites";
import { updateSiteVisibility } from "./fixtures/stored";
import { u8 } from "./helpers";
import { issue, keyed, origin, preview } from "./preview-fixture";

beforeEach(async () => {
  const data = await mkdtemp(join(tmpdir(), "exhibit-"));
  onTestFinished(() => rm(data, { recursive: true, force: true }));
  vi.stubEnv("RESLOPE_DATA_DIR", data);
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
});

async function poster(visibility?: "private") {
  const files = [
    { relpath: "index.html", bytes: u8('<html><head><title>Poster</title></head><body><img src="a.png"></body></html>') },
    { relpath: "a.png", bytes: Uint8Array.of(137, 80, 78, 71) },
  ];
  const { site } = await createSite({ mode: "folder", files }, {});
  if (visibility) await updateSiteVisibility(site.id, visibility);
  return site;
}

describe("A sandboxed page requests its relative image without cookies", () => {
  async function refused(site: Site, key?: string) {
    const segment = key === undefined ? site.slug : site.slug + "~" + key;
    expect((await preview(segment, "a.png")).status).toBe(404);
  }

  it("serves the bytes with a grant for this site", async () => {
    const image = await preview(await keyed(await poster("private")), "a.png");
    expect(image.status).toBe(200);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(Uint8Array.of(137, 80, 78, 71));
  });

  it("requires a grant for a private image", async () => {
    await refused(await poster("private"));
  });

  it("declines a grant for a different site", async () => {
    await refused(await poster("private"), await issue(await poster()));
  });

  it("declines a grant one second past its lifetime", async () => {
    const site = await poster("private");
    await refused(site, await issue(site, Date.now() - PREVIEW_KEY_TTL_MS - 1000));
  });

  const malformed = ["", "not-a-key", "abc.def", "999999999999.x"];
  it("keeps rejecting malformed suffixes on successive reads of the same image", async () => {
    const site = await poster("private");
    for (const key of malformed) await refused(site, key);
  });

  it.each(malformed)("declines the malformed suffix %j", async key => {
    await refused(await poster("private"), key);
  });
});

describe("Resolving links from the entry HTML", () => {
  async function base(segment: string, token?: string) {
    const response = await preview(segment, [], "", token ? { "x-edit-token": token } : {});
    expect(response.status).toBe(200);
    const href = (await response.text()).match(/<base href="([^"]+)">/)?.[1];
    expect(href).toMatch(/\/$/);
    return href!;
  }

  it("keeps the public path stable", async () => {
    const site = await poster();
    expect(await base(site.slug)).toBe(`/api/preview/${site.slug}/`);
  });

  it("reuses the entire path on reload without extending the grant", async () => {
    const segment = await keyed(await poster("private"));
    expect(await base(segment)).toBe(`/api/preview/${segment}/`);
  });

  it("issues a fresh, usable path to an authenticated editor", async () => {
    const site = await poster("private");
    const earlier = await issue(site, Date.now() - 60_000);
    const href = await base(site.slug, site.editToken);
    const start = `/api/preview/${site.slug}~`;
    expect(href.startsWith(start)).toBe(true);
    expect(href).not.toContain(earlier);
    const grant = await readScopedPreviewKey(href.slice(start.length, -1), site);
    expect(grant?.versionId).toBe(site.currentVersionId);
  });
});

describe("The preview path segment", () => {
  it.each([
    ["abc123", "abc123", null],
    ["abc~123.sig~tail", "abc", "123.sig~tail"],
  ] as const)("splits %s only at its first separator", (input, slug, key) => {
    expect(splitSlugKey(input)).toEqual({ slug, key });
  });

  it.each([[null, "/api/preview/s/"], ["1.k", "/api/preview/s~1.k/"]])("resolves a relative file under key %j", (key, path) => {
    expect(previewBaseHref("s", key)).toBe(path);
  });

  it("keeps the reserved separator out of generated slugs", async () => {
    for (let n = 0; n < 30; n++) expect((await poster()).slug).not.toContain(PREVIEW_KEY_SEP);
  });
});

describe("Which keys the server recognises", () => {
  function requireSignIn() {
    vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example.test/oidc");
    vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "sample");
    vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "test-provider");
  }

  it("accepts its own key with sign-in enabled", async () => {
    const site = await poster();
    requireSignIn();
    expect(await readScopedPreviewKey(await issue(site), site)).toMatchObject({ versionId: site.currentVersionId });
  });

  it.each(["enabled", "disabled"])("rejects the old edit-token signature with sign-in %s", async enforced => {
    const site = await poster();
    if (enforced === "enabled") requireSignIn();
    const until = Date.now() + 60_000;
    const legacy = createHmac("sha256", site.editToken).update(["preview-key", site.id, until].join("|")).digest("base64url");
    expect(await readScopedPreviewKey(until + "." + legacy, site)).toBeNull();
  });

  it.each(["NaN", String(Date.now() + 86_400_000)])("rejects %s in place of the format prefix", async prefix => {
    const site = await poster();
    const [, data] = (await issue(site)).split(".");
    expect(await readScopedPreviewKey(prefix + "." + data, site)).toBeNull();
  });

  it("rejects an altered key even when the format prefix remains intact", async () => {
    const site = await poster();
    const key = await issue(site);
    const changed = key.slice(0, 3) + (key[3] === "A" ? "B" : "A") + key.slice(4);
    expect(await readScopedPreviewKey(changed, site)).toBeNull();
  });
});
