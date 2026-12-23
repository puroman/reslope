import { describe, expect, it } from "vitest";
import { createSite } from "@/lib/sites";
import { detectEntry, normalizeUpload } from "@/lib/upload";
import type { UploadInput } from "@/lib/types";
import { folderFiles, makeZip, readVersionFile, u8 } from "./helpers";

const page = (name: string) => `<html><head><title>${name}</title></head><body>Tour dates</body></html>`;
const dates = page("Concert calendar");

async function publish(source: UploadInput) {
  const { site, version } = await createSite(source);
  const read = (path: string) => readVersionFile(site.id, version.id, path);
  return { site, version, read };
}

describe("Publishing one HTML page", () => {
  it.each([
    { mode: "paste", html: dates },
    { mode: "file", filename: "schedule.html", bytes: u8(dates) },
  ] as const)("uses the page title and stores index.html for $mode", async input => {
    const expected = { title: "Concert calendar", kind: "single" };
    expect(normalizeUpload(input)).toMatchObject({ ...expected, entry: "index.html" });
    const { site, version, read } = await publish(input);
    expect(site).toMatchObject(expected);
    expect(version).toMatchObject({ entry: "index.html", fileCount: 1 });
    expect(await read("index.html")).toBe(dates);
  });

  it.each([dates, "<title>Opening</title>"])("gives a supplied title priority for %s", async html => {
    const { site } = await publish({ mode: "paste", title: "Season tickets", html });
    expect(site.title).toBe("Season tickets");
  });

  it.each(["   ", "  \t "])("refuses a whitespace-only paste of %j", html => {
    expect(() => normalizeUpload({ mode: "paste", html })).toThrow(/empty/);
  });

  it("refuses a standalone script", () => {
    expect(() => normalizeUpload({ mode: "file", filename: "calendar.js", bytes: u8("draw()") })).toThrow(/\.html/);
  });
});

describe("Choosing which page opens first", () => {
  const folder = (source: Record<string, string>) => normalizeUpload({ mode: "folder", files: folderFiles(source) });

  it.each(["first", "second"])("prefers the root index when it arrives %s", async position => {
    const files = folderFiles({
      "index.html": '<html><head><title>Box office</title></head><body><a href="dates.html">Dates</a></body></html>',
      "dates.html": "<h1>Evening shows</h1>",
      "ui/dates.js": "draw()",
    });
    if (position === "second") [files[0], files[1]] = [files[1], files[0]];
    const { site, version, read } = await publish({ mode: "folder", files });
    expect(site).toMatchObject({ kind: "folder", title: "Box office" });
    expect(version).toMatchObject({ entry: "index.html", fileCount: 3 });
    expect(await read("ui/dates.js")).toBe("draw()");
  });

  it.each([false, true])("unwraps files in order with desktop metadata present = %s", metadata => {
    const result = folder({
      "tour/index.html": "<title>Concert calendar</title>", "tour/print.css": "",
      ...(metadata && { "tour/.DS_Store": "view" }),
    });
    expect(result).toMatchObject({ entry: "index.html", title: "Concert calendar" });
    expect(result.files.map(file => file.relpath)).toEqual(["index.html", "print.css"]);
  });

  it.each(["calendar.html", "events/calendar.html"])("opens the only HTML file at %s", path => {
    expect(folder({ [path]: dates, "ui/style.css": "" }).entry).toBe(path);
  });

  it("refuses an ambiguous pair of pages", () => {
    expect(() => detectEntry(["morning.html", "evening.html", "theme.css"])).toThrow(/Could not determine the entry file/);
  });

  it("refuses a tree without HTML", () => {
    expect(() => detectEntry(["ui/theme.css"])).toThrow(/No HTML file/);
  });
});

describe("Website ZIP import", () => {
  it("ignores desktop metadata before unwrapping a folder", async () => {
    const bytes = makeZip({
      "show/index.html": dates, "show/ui/theme.css": "h1{}", "show/.DS_Store": "view", "__MACOSX/show/._index.html": "finder",
    });
    const { site, version, read } = await publish({ mode: "zip", bytes });
    expect(site).toMatchObject({ kind: "folder", title: "Concert calendar" });
    expect(version).toMatchObject({ entry: "index.html", fileCount: 2 });
    expect(await read("ui/theme.css")).toBe("h1{}");
  });

  it("keeps both pages and the stylesheet linked from the entry", async () => {
    const css = "body{color:navy}";
    const bytes = makeZip({
      "build/index.html": '<title>Venue</title><a href="dates.html">Dates</a><link rel="stylesheet" href="ui/print.css">',
      "build/dates.html": dates, "build/ui/print.css": css,
    });
    const { site, version, read } = await publish({ mode: "zip", bytes });
    expect(site.kind).toBe("folder");
    expect(version).toMatchObject({ entry: "index.html", fileCount: 3 });
    expect(await read("dates.html")).toBe(dates);
    expect(await read("ui/print.css")).toBe(css);
  });

  const unsafe = () => makeZip({ "index.html": dates, "../extra.html": page("Unlisted") });

  it("rejects a parent path during normalization", () => {
    expect(() => normalizeUpload({ mode: "zip", bytes: unsafe() })).toThrow(/unsafe|invalid|escapes/i);
  });

  it("refuses to create a site from an archive with a parent path", async () => {
    await expect(publish({ mode: "zip", bytes: unsafe() })).rejects.toThrow(/unsafe|invalid|escapes/i);
  });
});
