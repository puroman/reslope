import { expect, it } from "vitest";
import { GET as thumbnail } from "@/lib/application/preview-file";
import { runNextPackageJob } from "@/lib/package-jobs";
import { member, origin, type Peer } from "./session";

const cover = { html: "<p>Expedition route</p>", operation_key: "route:initial" };
async function publish(client: Peer, source: object) {
  const reply = await client.invoke("publish", { ...source, share: false });
  const [body, note] = reply.content as { text: string }[];
  const result = JSON.parse(body.text);
  expect(reply.isError).not.toBe(true);
  expect(reply.structuredContent).toEqual(result);
  return { result, note: note?.text };
}

it("prompts for a visual once per new publication", async () => {
  const client = await member();
  const { result, note } = await publish(client, cover);
  expect(result.slug).toBeTruthy();
  expect(result.preview).toBeUndefined();
  expect(note).toContain("reslope_set_preview");
  expect(result.previewNextStep).toMatchObject({
    tool: "reslope_set_preview", arguments: { require_visual: true, slug: result.slug, expected_version: result.versionId },
  });
  expect((await publish(client, cover)).note).toBeUndefined();
  expect((await publish(client, { html: cover.html, preview: "page" })).note).toBeUndefined();
  const tree = await publish(client, { files: [{ path: "index.html", content: cover.html }] });
  expect(tree.result.previewNextStep.skill).toContain("Find the one idea");
});

it("rejects a headline without an image when a visual is required", async () => {
  const client = await member();
  const { previewNextStep } = await client.ok("publish", cover);
  const error = await client.refused("set_preview", { ...previewNextStep.arguments, card: { headline: "Crossing" } });
  expect(error.error).toContain("needs a visual");
});

it("lets agents guard both setting and clearing the cover shown to readers", async () => {
  const { ok, refused } = await member();
  const { slug, versionId } = await ok("publish", cover);
  const card = { template: "research", useDescription: true };
  const stale = { slug, expected_recommendation: "earlier" };
  expect(await refused("set_preview", { ...stale, card })).toMatchObject({ code: "preview_conflict" });
  await ok("set_preview", { slug, expected_recommendation: versionId, card });
  expect(await refused("set_preview", { ...stale, mode: "default" })).toMatchObject({ code: "preview_conflict" });
  await ok("set_preview", { slug, expected_recommendation: versionId, mode: "default" });
});

it("protects a saved visual from reuse of the first suggestion", async () => {
  const { ok, refused } = await member();
  const { slug, previewNextStep } = await ok("publish", cover);
  const choice = previewNextStep.arguments;
  await ok("set_preview", { ...choice, html: "<svg><rect width='8' height='6'/></svg>" });
  expect(await refused("set_preview", { ...choice, html: "<p>Overwritten</p>" })).toMatchObject({ code: "preview_conflict" });
  expect((await ok("get_artifact", { slug })).preview.source).toBe("html");
});

it("does not apply an old page choice to a newer publication", async () => {
  const { ok, refused } = await member();
  const { slug, versionId: expected_version } = await ok("publish", cover);
  const update = await ok("update", { slug, expected_version, html: "<p>Alternate route</p>" });
  expect(update.previewNextStep).toBeUndefined();
  expect(await refused("set_preview", { slug, expected_version, mode: "page" })).toMatchObject({ code: "preview_conflict" });
});

it.each(["bundled", "automatic"])("waits until processing to resolve a %s package preview", async source => {
  const client = await member();
  const asset = source === "bundled"
    ? { path: "preview.html", content: "<html><body>Climbing notes</body></html>" }
    : { path: "stages.json", content: "[]" };
  const { result, note } = await publish(client, { files: [{ path: "index.html", content: cover.html }, asset] });
  expect(note).toBeUndefined();
  await runNextPackageJob();
  const ticket = { upload_id: result.versionId };
  if (source === "automatic") {
    const reply = await client.invoke("upload_status", ticket);
    expect(reply.structuredContent).toMatchObject({ status: "completed", result: { previewNextStep: { tool: "reslope_set_preview" } } });
    expect(reply.content).toContainEqual(expect.objectContaining({ text: expect.stringContaining("automatic capture") }));
    return;
  }
  const { result: completed } = await client.ok("upload_status", ticket);
  expect(completed.previewNextStep).toBeUndefined();
  const { slug } = completed;
  await client.ok("set_visibility", { slug, visibility: "public" });
  const resultPage = await thumbnail(new Request(origin + "/api/preview/" + slug + "?thumb=1"), { params: Promise.resolve({ slug }) });
  expect(await resultPage.text()).toContain("Climbing notes");
});
