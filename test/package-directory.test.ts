import { expect, it } from "vitest";
// @ts-expect-error jsdom ships without TypeScript declarations.
import { JSDOM } from "jsdom";
import { translatorFor } from "@reslope/contracts/i18n";
import { validatePackageEntries } from "@/lib/package-directory";
import { standaloneTokens } from "@/lib/standalone-page";
import { normalizeUpload } from "@/lib/upload";
import { directoryPage, refreshDirectory } from "@/lib/viewing/package-directory";

const file = (path: string, size = 0) => ({ path, size });

function listing(title: string, files: ReturnType<typeof file>[], folders: string[] = []) {
  const html = directoryPage(files, folders, title, standaloneTokens, translatorFor("en"));
  const document: Document = new JSDOM(html).window.document;
  const all = (selector: string) => Array.from(document.querySelectorAll(selector));
  return { html, document, all };
}

it("offers both index pages as links alongside the unpopulated folder", () => {
  const { all, document } = listing("Reports", [
    file("report/index.html", 20), file("other/index.HTML", 30),
  ], ["empty"]);
  expect(all("#file-tree a").map(link => link.getAttribute("href"))).toEqual([
    "other/index.HTML", "report/index.html",
  ]);
  expect(document.querySelector(".empty")?.closest("details")?.querySelector(".name")?.textContent).toBe("empty");
});

it("embeds dark mode and pixel sizes without fetching styles or scripts", () => {
  const { document } = listing("Notes", [file("notes.html", 1)]);
  const styles = document.querySelector("style")?.textContent;
  expect(styles).toContain("@media (prefers-color-scheme:dark)");
  expect(styles).toMatch(/--icon-md:\d+px/);
  expect(styles).toMatch(/--control-lg:\d+px/);
  expect(document.querySelector('link[rel~="stylesheet"], script[src]')).toBeNull();
});

it("displays markup literally and encodes a hash in a file link", () => {
  const name = '<img onerror="x">#.html';
  const title = "<script>x</script>";
  const { html, document } = listing(title, [file(name)]);
  expect(html).not.toContain(title);
  expect(html).not.toContain('<img onerror="x">');
  expect(document.title).toBe(title);
  expect(document.querySelector("a .name")?.textContent).toBe(name);
  expect(document.querySelector("a")?.getAttribute("href")).toBe(encodeURIComponent(name));
});

it("pairs each filename with its own icon and size, linking what a page can show", () => {
  const types = {
    "index.html": "code", "photo.png": "image", "clip.mov": "media", "backup.7z": "archive",
    "data.xlsx": "sheet", "notes.pdf": "text", "read me.md": "text", ".env": "file", ".aws/keys.json": "code", "unknown.bin": "file",
  };
  const { html, all, document } = listing("<Report>", Object.keys(types).map(path => file(path, 2048)), ["empty"]);
  expect(html).toContain("&lt;Report&gt;");
  expect(all("a").map(link => link.getAttribute("href"))).toEqual(["clip.mov", "index.html", "notes.pdf", "photo.png", "read%20me.md"]);
  expect(document.querySelector('summary [data-file-type="folder"]')).toBeTruthy();
  for (const [path, type] of Object.entries(types)) {
    const row = document.querySelector('[data-path="' + path + '"]');
    expect(row?.querySelector("[data-file-type]")?.getAttribute("data-file-type"), path).toBe(type);
    expect(row?.querySelector("small")?.textContent, path).toBe("2 KiB");
  }
  expect(all('button[aria-controls="file-tree"]').map(button => button.getAttribute("data-expand")))
    .toEqual(["true", "false"]);
});

it("links the files of a list that an earlier release stored", () => {
  const files = [file("a/<b> $&.txt", 5), file("a/notes.pdf"), file(".env"), file("long.log", 3e6), file("x.docx")], { html } = listing("Files", files);
  const stored = html.replace(/<a class="file-row" href="[^"]*">([^]*?)<\/a>/g, '<div class="file-row">$1</div>').replaceAll("<details>", "<details open>");
  expect(stored).not.toContain("href=");
  expect(refreshDirectory(stored, files)).toBe(html);
  expect(html.match(/href="[^"]*"/g)).toEqual(['href="a/%3Cb%3E%20%24%26.txt"', 'href="a/notes.pdf"']);
});

it("leaves the parent, child and empty folder closed on first paint", () => {
  const { all } = listing("Files", [file("a/b/index.html", 1)], ["empty"]);
  expect(all("details > summary .name").map(node => node.textContent)).toEqual(["a", "b", "empty"]);
  expect(all("details")).toHaveLength(3);
  expect(all("details[open]")).toEqual([]);
  expect(all("details[name]")).toEqual([]);
});

it("has no folder actions when the tree is just a text file", () => {
  expect(listing("Files", [file("file.txt")]).all("[data-expand]")).toEqual([]);
});

it("accepts and displays dotfiles, tool directories and hidden folders", () => {
  const paths = [".env", "a/.git/config", "node_modules/lib/app.js", "runs/.manager.lock",
    "runs/.credential.key", ".reports/index.html"];
  const files = paths.map(path => file(path));
  const folders = [".empty"];
  expect(() => validatePackageEntries(files, folders)).not.toThrow();
  const { all } = listing("Files", files, folders);
  expect(all("summary .name").map(node => node.textContent)).toContain(".empty");
  for (const path of paths) {
    const row = all("[data-path]").find(node => node.getAttribute("data-path") === path);
    expect(row?.querySelector(".name")?.textContent).toBe(path.split("/").at(-1));
  }
});

it.each([
  ["../evil", /unsafe relative path/],
  ["/absolute", /invalid relative path/],
  ["C:/windows", /invalid relative path/],
  ["a/../../b", /unsafe relative path/],
  [".artifact-package/original", /reserved/],
  ["a/.artifact-package/original", /reserved/],
] as const)("refuses the package entry %s", (path, reason) => {
  expect(() => validatePackageEntries([file(path, 1)], [])).toThrow(reason);
});

it("compares names after Unicode normalization", () => {
  expect(() => validatePackageEntries([file("é.txt"), file("e\u0301.txt")], [])).toThrow(/Duplicate path/);
});

it("rejects a file used as the parent of another entry", () => {
  expect(() => validatePackageEntries([file("a"), file("a/b")], [])).toThrow(/File\/directory collision/);
});

it("still opens index.html at the root of an ordinary folder upload", () => {
  const files = [{ relpath: "dist/index.html", bytes: Buffer.from("hello") }];
  const upload = normalizeUpload({ files, mode: "folder" });
  expect(upload.entry).toBe("index.html");
});
