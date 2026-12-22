import { afterEach, expect, it, vi } from "vitest";
afterEach(() => vi.unstubAllEnvs());

it("marks artifact content noindex when off", async () => {
  const { createSite } = await import("@/lib/sites");
  const { GET } = await import("@/lib/application/preview-file");
  const { closeDbForTests } = await import("@/lib/db");
  process.env.RESLOPE_DEFAULT_VISIBILITY = "public";
  try {
    const { site } = await createSite({ mode: "paste", html: "<h1>Public</h1>" }, {});
    const get = () => GET(new Request(`https://hub.example/api/preview/${site.slug}`), { params: Promise.resolve({ slug: site.slug }) });
    expect((await get()).headers.get("x-robots-tag")).toBeNull();
    vi.stubEnv("RESLOPE_INDEXING", "off");
    const off = await get();
    expect(off.status).toBe(200);
    expect(off.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  } finally {
    delete process.env.RESLOPE_DEFAULT_VISIBILITY;
    await closeDbForTests();
  }
});
