import { expect, it } from "vitest";
import { routes } from "../../apps/api/src/http/listener";
import { runNextPackageJob } from "@/lib/package-jobs";
import { bearer, draft, file, member, origin } from "../remote-mcp/session";

/** What a browser without cookies or a token gets. */
const visit = (url: string) => routes("", new AbortController().signal).request(url);

it("finds an upload whose ID was lost, finishes it and follows it to the end", async () => {
  const owner = await member("author"), stranger = await member("stranger");
  const upload = await draft(owner, { title: "Tide tables", package: { source: "folder" } });
  await upload.write(file("<h1>Spring tide</h1>"));

  const { uploads, jobs } = await owner.ok("upload_list");
  expect(uploads).toMatchObject([{ versionId: upload.upload_id, title: "Tide tables", source: "folder", receivedFiles: 1 }]);
  expect(jobs).toEqual([]);

  await owner.ok("publish", { upload_id: uploads[0].versionId, title: "Tide tables" });
  expect(await owner.ok("upload_list")).toMatchObject({ uploads: [], jobs: [{ versionId: upload.upload_id, status: "queued" }] });
  await runNextPackageJob();
  const done = await owner.ok("upload_list");
  expect(done).toMatchObject({ uploads: [], jobs: [{ versionId: upload.upload_id, status: "completed" }] });
  expect((await owner.ok("read", { slug: done.jobs[0].result.slug })).text).toContain("Spring tide");
  expect(await stranger.ok("upload_list")).toEqual({ uploads: [], jobs: [] });
});

it("drops a cancelled upload from the list", async () => {
  const owner = await member("author"), { upload_id } = await draft(owner);
  expect((await owner.ok("upload_list")).uploads).toHaveLength(1);
  await owner.ok("upload_cancel", { upload_id });
  expect((await owner.ok("upload_list")).uploads).toEqual([]);
});

it("gives an address that opens a private version without a token, until the token is revoked", async () => {
  const owner = await member("author"), stranger = await member("stranger");
  const { slug, versionId } = await owner.ok("publish", { title: "Tide tables", html: "<h1>Neap tide</h1>", share: false });
  await owner.ok("update", { slug, expected_version: versionId, html: "<h1>Spring tide</h1>" });
  await stranger.refused("preview_address", { slug });

  const current = await owner.ok("preview_address", { slug });
  expect(await (await visit(current.url)).text()).toContain("Spring tide");
  const earlier = await owner.ok("preview_address", { slug, version_id: versionId });
  expect(earlier.versionId).toBe(versionId);
  expect(await (await visit(earlier.url)).text()).toContain("Neap tide");
  const renewed = await owner.ok("preview_address", { slug, version_id: versionId, binding: earlier.binding });
  expect(renewed.binding).toBe(earlier.binding);

  const revoked = await routes("", new AbortController().signal).request(origin + "/api/v1/me/tokens/current", { method: "DELETE", headers: bearer(owner.token) });
  expect(revoked.status).toBe(200);
  for (const { url } of [current, earlier, renewed]) expect((await visit(url)).status).toBe(404);
});
