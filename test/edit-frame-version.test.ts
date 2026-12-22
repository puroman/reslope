import { expect, it } from "vitest";
import { listVersions } from "@/lib/sites";
import { EDITOR_MARK } from "@/lib/editor-bootstrap";
import { frame, save, upload } from "./frame-fixture";

const story = (text: string) => `<html><head><title>Log</title></head><body><p>${text}</p></body></html>`;
async function history() {
  const { slug, editToken } = await upload(story("出发"));
  const response = await save(slug, { content: story("到达") }, editToken);
  expect(response.status).toBe(200);
  const { versionId } = await response.json();
  const versions = (await listVersions(slug))!;
  expect(versions).toMatchObject([{ id: versionId, current: true }, { current: false }]);
  return { slug, editToken, first: versions[1].id, current: versionId };
}

it.each(["first", "current", "unspecified"] as const)("aligns the %s revision with its header and markers", async choice => {
  const site = await history();
  const selected = choice === "unspecified" ? undefined : site[choice];
  const response = await frame(site.slug, site.editToken, selected);
  expect(response.status).toBe(200);
  expect(response.headers.get("x-reslope-editor-version")).toBe(selected ?? site.current);
  const source = await response.text();
  expect(source).toContain(EDITOR_MARK);
  expect(source).toContain(choice === "first" ? "出发" : "到达");
  expect(source).not.toContain(choice === "first" ? "到达" : "出发");
});

async function refused(response: Response, status: number) {
  expect(response.status).toBe(status);
  const result = await response.text();
  for (const text of [EDITOR_MARK, "出发", "到达", "密件", "山路"]) expect(result).not.toContain(text);
}

it("does not substitute the current page for a missing ID", async () => {
  const { slug, editToken } = await history();
  await refused(await frame(slug, editToken, "ver_missing"), 404);
});

it("conceals another site's source even from the requested site's editor", async () => {
  const mine = await upload(story("山路"));
  const other = await upload(story("密件"));
  const [revision] = (await listVersions(other.slug))!;
  await refused(await frame(mine.slug, mine.editToken, revision.id), 404);
});

it("denies an anonymous request for a real historical version", async () => {
  const { slug, first } = await history();
  await refused(await frame(slug, undefined, first), 403);
});

it("denies anonymous guesses before reporting a missing ID", async () => {
  const { slug } = await upload(story("出发"));
  await refused(await frame(slug, undefined, "ver_missing"), 403);
});
