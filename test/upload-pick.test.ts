import { expect, it } from "vitest";
import { translatorFor } from "@reslope/contracts/i18n";
import { droppedFiles, fmtBytes, isEmpty, isSafePath, packageFor, pickedFiles, pickedFolder } from "@reslope/ui/upload/core/files";

const t = translatorFor("en");
const file = (path: string) => ({ path, file: new File(["x"], path.split("/").pop()!) });
const paths = ({ files }: { files: { path: string }[] }) => files.map(({ path }) => path);

type Node = { name: string; children?: Node[]; body?: string };
function entry(node: Node, parent = ""): FileSystemEntry {
  const fullPath = `${parent}/${node.name}`;
  if (!node.children) return { isFile: true, isDirectory: false, fullPath, name: node.name, file: (ok: (f: File) => void) => ok(new File([node.body ?? "x"], node.name)) } as unknown as FileSystemEntry;
  let read = false;
  return { isFile: false, isDirectory: true, fullPath, name: node.name, createReader: () => ({ readEntries: (ok: (batch: FileSystemEntry[]) => void) => { const batch = read ? [] : node.children!.map(c => entry(c, fullPath)); read = true; queueMicrotask(() => ok(batch)); } }) } as unknown as FileSystemEntry;
}
function transfer(roots: Node[]): DataTransfer {
  const items = roots.map(root => ({ kind: "file", webkitGetAsEntry: () => entry(root) }));
  return { items, files: [] } as unknown as DataTransfer;
}

it("reads a dropped folder through webkitGetAsEntry, without its wrapper or OS metadata, named after it", async () => {
  const picked = await droppedFiles(transfer([{ name: "my-site", children: [
    { name: "index.html", body: "<h1>Hi</h1>" }, { name: ".DS_Store" }, { name: "assets", children: [{ name: "app.css" }] }, { name: "empty", children: [] },
  ] }]), t);
  expect(picked.folder?.name).toBe("my-site");
  expect(paths(picked).sort()).toEqual(["assets/app.css", "index.html"]);
  expect(picked.folder?.directories.sort()).toEqual(["assets", "empty"]);
});

it("keeps several dropped roots side by side and falls back to the plain file list", async () => {
  const picked = await droppedFiles(transfer([{ name: "one", children: [{ name: "a.html" }] }, { name: "two", children: [{ name: "b.html" }] }]), t);
  expect(paths(picked).sort()).toEqual(["one/a.html", "two/b.html"]);
  expect(picked.folder?.name).toBeUndefined();
  const zip = new File(["PK"], "site.zip");
  const plain = await droppedFiles({ items: [{ kind: "file", webkitGetAsEntry: () => null }], files: [zip] } as unknown as DataTransfer, t);
  expect(plain).toEqual({ files: [{ path: "site.zip", file: zip }] });
});

it("refuses a dropped folder when one of its files cannot be read", async () => {
  const unreadable = { ...entry({ name: "photo.png" }, "/album"), file: (_ok: unknown, no: (error: Error) => void) => no(new Error("NotReadableError")) };
  const album = { isFile: false, isDirectory: true, fullPath: "/album", name: "album", createReader: () => {
    const batches = [[entry({ name: "index.html" }, "/album"), unreadable], []];
    return { readEntries: (ok: (batch: unknown[]) => void) => ok(batches.shift()!) };
  } };
  await expect(droppedFiles({ items: [{ kind: "file", webkitGetAsEntry: () => album }], files: [] } as unknown as DataTransfer, t)).rejects.toThrow("album/photo.png");
});

it("reads every batch of a large dropped folder in a stable order", async () => {
  const batches = [["a.html", "b.html"], ["c.html"], []].map(names => names.map(name => entry({ name }, "/site")));
  const site = { isFile: false, isDirectory: true, fullPath: "/site", name: "site", createReader: () => ({ readEntries: (ok: (batch: unknown[]) => void) => ok(batches.shift()!) }) };
  expect(paths(await droppedFiles({ items: [{ kind: "file", webkitGetAsEntry: () => site }], files: [] } as unknown as DataTransfer, t))).toEqual(["a.html", "b.html", "c.html"]);
});

it("removes a folder's wrapper and only safe system metadata, and keeps hidden files", () => {
  const picked = pickedFolder(["dist/index.html", "dist/assets/app.css", "dist/.DS_Store", "dist/Thumbs.db", "dist/__MACOSX/._index.html", "dist/.env", "dist/../.DS_Store"].map(file), ["dist", "dist/assets", "dist/empty", "dist/__MACOSX"]);
  expect(paths(picked)).toEqual(["index.html", "assets/app.css", ".env", "../.DS_Store"]);
  expect(picked.folder).toEqual({ name: "dist", directories: ["assets", "empty"] });
});

it("does not flatten several folders", () => {
  const picked = pickedFolder([file("one/index.html"), file("two/index.html")]);
  expect(paths(picked)).toEqual(["one/index.html", "two/index.html"]);
  expect(picked.folder?.name).toBeUndefined();
});

it("keeps a folder that has nothing but empty folders in it", () => {
  expect(packageFor(pickedFolder([], ["site", "site/empty"]))).toEqual({ source: "folder", name: "site", directories: ["empty"] });
  expect(pickedFolder([], ["site"]).folder?.directories).toEqual(["site"]);
  expect(isEmpty(pickedFolder([], ["site"]))).toBe(false);
  expect(isEmpty(pickedFiles([]))).toBe(true);
});

it("keeps one-file folders distinct from standalone documents", () => {
  const report = new File(["pdf"], "report.pdf");
  expect(packageFor(pickedFiles([report]))).toBeUndefined();
  expect(packageFor(pickedFolder([{ path: "report.html", file: report }]))).toEqual({ source: "folder", directories: [] });
  expect(packageFor(pickedFiles([new File(["x"], "random.bin")]))).toEqual({ source: "folder", directories: [] });
  expect(packageFor(pickedFiles([report, new File(["x"], "index.html")]))).toEqual({ source: "folder", directories: [] });
});

it.each(["ZIP", "rar", "7z", "tar", "TAR.GZ", "tgz"])("sends %s archives as they are", extension => {
  expect(packageFor(pickedFiles([new File(["original"], `report.${extension}`)]))).toEqual({ source: "archive", name: `report.${extension}` });
});

it("recognises paths that would leave the upload", () => {
  for (const path of ["../index.html", "folder/../index.html", "folder\\index.html", "/index.html", "a//b", "."]) expect(isSafePath(path)).toBe(false);
  for (const path of ["index.html", ".env", "a/b c/…"]) expect(isSafePath(path)).toBe(true);
});

it.each([
  [0, "0 B"], [999, "999 B"], [1023, "1023 B"], [1024, "1 KB"], [2048, "2 KB"],
  [1024 ** 2, "1.0 MB"], [3 * 1024 ** 2, "3.0 MB"],
] as const)("formats %i bytes before an upload", (bytes, expected) => {
  expect(fmtBytes(bytes)).toBe(expected);
});
