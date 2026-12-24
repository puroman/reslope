import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/lib/application/fork";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { getSite } from "@/lib/db-sites";
import { createSite, editSite } from "@/lib/sites";
import { getPublisher } from "@/lib/storage";
import { committed, testAudit } from "./helpers";

beforeEach(async () => {
  await closeDbForTests();
  const directory = await mkdtemp(join(tmpdir(), "copy-conflict-"));
  vi.stubEnv("RESLOPE_DATA_DIR", directory);
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://idp/oidc");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "c");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "s");
  return async () => {
    vi.restoreAllMocks();
    await closeDbForTests();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  };
});

async function siteCount() {
  const [row] = await rbacQuery("SELECT COUNT(*) AS n FROM sites", []);
  return row.n;
}

it("prioritizes a retryable source change when the edit link also changes during copying", async () => {
  const page = (revision: string) => "<title>Src</title><body>" + revision + "</body>";
  const { site, version } = await createSite({ mode: "paste", html: page("v1") });
  const files = getPublisher("website");
  const copy = files.copyVersionTree.bind(files);
  let replacement: string | undefined;
  const staged = vi.spyOn(files, "copyVersionTree").mockImplementationOnce(async (...args) => {
    const saved = committed(await editSite(site.slug, { content: page("v2") }, testAudit()));
    expect(saved.version.id).not.toBe(version.id);
    replacement = saved.version.id;
    await rbacQuery("UPDATE sites SET edit_token=$1 WHERE id=$2", ["rotated-token", site.id]);
    return copy(...args);
  });

  const before = await siteCount();
  const request = new Request("https://x/api/v1/artifacts/" + site.slug + "/fork", {
    method: "POST",
    headers: { origin: "https://x", "x-forwarded-proto": "https", "x-edit-token": site.editToken },
  });
  const response = await POST(request, { params: Promise.resolve({ slug: site.slug }) });
  expect(staged).toHaveBeenCalled();
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ retryable: true, code: "source_changed" });
  expect(await siteCount()).toBe(before);
  expect(await getSite(site.id)).toMatchObject({
    currentVersionId: replacement, editToken: "rotated-token",
  });
});
