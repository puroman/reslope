import { afterEach, describe, expect, it } from "vitest";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { createSite, editSite, getSiteView } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { committed, exists, folderFiles, readVersionFile, testAudit, versionFilePath } from "./helpers";

isolatePostgres();
afterEach(drainAfterResponseWork);

const entry = "index.html";
const page = (title: string, body: string) => `<html><head><title>${title}</title></head><body>${body}</body></html>`;
const folder = (assets: Record<string, string> = {}) => createSite({
  mode: "folder", files: folderFiles({ [entry]: "<body>Station</body>", ...assets }),
});

async function revise(first: Awaited<ReturnType<typeof createSite>>, content: string, path?: string) {
  const { site, version } = first;
  const change = path === undefined ? { content } : { content, path };
  const saved = committed(await editSite(site.slug, change, testAudit()));
  const current = await getSiteView(site.slug);
  expect(saved.version.id).not.toBe(version.id);
  expect(saved.version.source).toBe("edit");
  expect(current?.version.id).toBe(saved.version.id);
  const read = (id: string, file: string) => readVersionFile(site.id, id, file);
  expect(await read(saved.version.id, path ?? entry)).toBe(content);
  return {
    count: saved.version.fileCount,
    previous: (file: string) => read(version.id, file),
    latest: (file: string) => read(saved.version.id, file),
  };
}

describe("Files in successive revisions", () => {
  it("replaces the complete pasted page without changing the first version", async () => {
    const start = await createSite({ mode: "paste", html: page("Board", "Arrivals") });
    const result = await revise(start, page("Schedule", "Departures"));
    expect(result.count).toBe(1);
    expect(await result.previous(entry)).toBe(page("Board", "Arrivals"));
  });

  it("copies the entry and nested assets when a sibling changes", async () => {
    const stylesheet = "assets/board.css", detail = "platform.html";
    const start = await folder({ [stylesheet]: "body{color:black}", [detail]: "<h1>East</h1>" });
    const result = await revise(start, "<h1>West</h1>", detail);
    expect(result.count).toBe(3);
    expect(await result.previous(detail)).toBe("<h1>East</h1>");
    expect(await result.latest(stylesheet)).toBe("body{color:black}");
    expect(await result.latest(entry)).toBe("<body>Station</body>");
  });

  it("adds a second file only in the later revision", async () => {
    const start = await folder();
    const result = await revise(start, "<h1>South</h1>", "exit.html");
    expect(result.count).toBe(2);
    expect(await exists(versionFilePath(start.site.id, start.version.id, "exit.html"))).toBe(false);
  });

  it("rejects traversal and leaves the current version in place", async () => {
    const { site, version } = await folder();
    const request = { path: "../outside.html", content: "outside" };
    await expect(editSite(site.slug, request, testAudit())).rejects.toThrow(/unsafe relative path/);
    expect((await getSiteView(site.slug))?.version.id).toBe(version.id);
  });

  it("returns null for an unknown slug", async () => {
    expect(await editSite("missing-station", { content: "Arrivals" }, testAudit())).toBeNull();
  });
});
