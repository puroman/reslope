import { expect, it } from "vitest";
import { getSite, listVersions, softDeleteSite } from "@/lib/db-sites";
import { createId, type InsertVersionInput } from "@/lib/metadata-model";
import { commitVersion } from "@/lib/publication-service";
import { createSite, editSite } from "@/lib/sites";
import { committed, folderFiles, testAudit } from "./helpers";

async function startBuild() {
  const files = folderFiles({ "index.html": "<title>t</title>v1" });
  const { site, version } = await createSite({ mode: "folder", files });
  const submit = (id: string) => {
    const output: InsertVersionInput = {
      source: "build", id, siteId: site.id, fileCount: 1, entry: "index.html", byteSize: 10,
    };
    return commitVersion(site.id, output, undefined, version.id);
  };
  async function checkHistory(...ids: string[]) {
    expect((await getSite(site.id))?.currentVersionId).toBe(ids[0]);
    expect((await listVersions(site.id)).map(row => row.id)).toEqual(ids);
  }
  return { site, base: version.id, submit, checkHistory };
}

it("publishes the output on top of the version used for the build", async () => {
  const { base, submit, checkHistory } = await startBuild();
  const output = createId("ver");
  expect(await submit(output)).toBe("applied");
  await checkHistory(output, base);
});

it("keeps the user's intervening edit as the newest and only change", async () => {
  const { site, base, submit, checkHistory } = await startBuild();
  const change = { path: "index.html", content: "edited by the user mid-build" };
  const edit = committed(await editSite(site.slug, change, testAudit()));
  expect(edit.version.id).not.toBe(base);
  await checkHistory(edit.version.id, base);

  // A rejected build must not leave a row under the slug either.
  const misplaced = await listVersions(site.slug);
  expect(misplaced).toEqual([]);
  expect(await submit(createId("ver"))).toBe("stale");
  expect(await listVersions(site.slug)).toEqual(misplaced);
  await checkHistory(edit.version.id, base);
});

it("leaves a site deleted when a build finishes too late", async () => {
  const { site, submit, base, checkHistory } = await startBuild();
  await softDeleteSite(site.id);
  expect(await submit(createId("ver"))).toBe("gone");
  expect((await getSite(site.id))?.deletedAt).toBeTruthy();
  await checkHistory(base);
});

it("stores exactly the winner when two builds finish against one base", async () => {
  const { submit, base, checkHistory } = await startBuild();
  const outputs = [createId("ver"), createId("ver")];
  const outcomes = await Promise.all(outputs.map(submit));
  const winner = outcomes.indexOf("applied");
  expect(winner).toBeGreaterThanOrEqual(0);
  expect(outcomes[1 - winner]).toBe("stale");
  await checkHistory(outputs[winner], base);
});
