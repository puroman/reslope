import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PACKAGE_ORIGINAL, packageLandingPage } from "@reslope/contracts/package-contract";
import { preparePackage, versionStream } from "@/lib/package-processing";
import { getUploads } from "@/lib/storage";
import { createUploadSession, recordUploadedFile } from "@/lib/upload-session";
import { makeZip } from "./helpers";
import { tarFixture } from "./tar-fixture";

async function deposit(name: string, bytes: Uint8Array) {
  const upload = await createUploadSession({ packageOptions: { name, source: "archive" }, ownerKey: "a:cartographer" });
  const { siteId, versionId } = upload;
  const digest = createHash("sha256").update(bytes).digest("hex");
  await getUploads().writeFileToVersion(siteId, versionId, PACKAGE_ORIGINAL, bytes);
  await recordUploadedFile(upload, PACKAGE_ORIGINAL, bytes.length, digest);
  return {
    upload,
    async open() {
      const tree = await preparePackage(upload);
      expect(tree.archive).toMatchObject({ name, sha256: digest, size: bytes.length });
      const original = versionStream(siteId, versionId, PACKAGE_ORIGINAL, bytes.length);
      expect(Buffer.from(await new Response(original).arrayBuffer())).toEqual(Buffer.from(bytes));
      expect(Buffer.from(await getUploads().read(siteId, versionId, PACKAGE_ORIGINAL))).toEqual(Buffer.from(bytes));
      return tree;
    },
    async text(path: string) {
      return Buffer.from(await getUploads().read(siteId, versionId, path)).toString();
    },
  };
}

const rar = (kind: string) => readFile("test/fixtures/archives/test_read_format_rar5_" + kind + ".rar");
const sheet = "tiles/" + "contour-".repeat(18) + "east.txt";

async function pack(format: string) {
  const cwd = await mkdtemp(join(tmpdir(), "map-"));
  try {
    await mkdir(join(cwd, "tiles"));
    await mkdir(join(cwd, "blank"));
    await writeFile(join(cwd, sheet), "east");
    await writeFile(join(cwd, "index.html"), "symbols");
    const paths = format === "7zip" ? ["index.html", sheet] : [sheet, "index.html"];
    const tool = process.env.BSDTAR || (process.platform === "darwin" ? "/opt/homebrew/opt/libarchive/bin/bsdtar" : "bsdtar");
    return execFileSync(tool, ["--format=" + format, "-cf", "-", ...paths, "blank"], { cwd });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function flip(bytes: Buffer, position: number) {
  const copy = Buffer.from(bytes);
  copy[position] ^= 1;
  return copy;
}

describe.skipIf(process.env.ARCHIVE_INTEGRATION !== "1")("Publishing an archive", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  describe("Files a reader gets alongside the original download", () => {
    it("removes one enclosing directory after filtering desktop metadata", async () => {
      const atlas = await deposit("地図.zip", makeZip({
        "field atlas/": "", "field atlas/index.html": "map", "field atlas/north/": "", "field atlas/north/scale.css": "body{}",
        "field atlas/south/": "", "field atlas/legend.md": "# Key", "field atlas/.DS_Store": "finder",
        "__MACOSX/": "", "__MACOSX/field atlas/._index.html": "extra",
      }));
      const tree = await atlas.open();
      expect(tree.directories.sort()).toEqual(["north", "south"]);
      expect(tree.ignored.sort()).toEqual(["__MACOSX", "__MACOSX/field atlas/._index.html", "field atlas/.DS_Store"]);
      expect(tree.files).toEqual([{ path: "index.html", size: 3 }, { path: "north/scale.css", size: 6 }, { path: "legend.md", size: 5 }]);
      expect(packageLandingPage(tree)).toBe("index.html");
      expect(await atlas.text("index.html")).toBe("map");
    });

    it("retains a mixed ZIP with Unicode content, a nested index and no root index", async () => {
      const archive = await deposit("地図.zip", makeZip({
        "river/index.html": "tributaries", "overview.htm": "basin", "sand/": "", "grid.bin": "101", "山/川.txt": "流域",
      }));
      const tree = await archive.open();
      expect(tree.files).toHaveLength(4);
      expect(tree.directories).toContain("sand");
      expect(await archive.text("山/川.txt")).toBe("流域");
      expect(packageLandingPage(tree)).toBeNull();
    });

    it("keeps nested indexes distinct when the root has its own page", async () => {
      const atlas = await deposit("survey.zip", makeZip({
        "index.html": "world", "台北/index.html": "city", "台北/key.bin": "key", "future/": "",
      }));
      const tree = await atlas.open();
      expect(tree.directories).toContain("future");
      expect(tree.files.map(file => file.path)).toEqual(["index.html", "台北/index.html", "台北/key.bin"]);
      expect(await atlas.text("台北/index.html")).toBe("city");
      expect(await atlas.text("index.html")).toBe("world");
      expect(await atlas.text("台北/key.bin")).toBe("key");
    });

    it("keeps dotfiles, empty hidden folders and dependencies", async () => {
      const source = { ".git/config": "local", ".maps/index.html": "field", ".hold/": "", "node_modules/a.js": "1",
        "build/.manager.lock": "", "build/.credential.key": "example" };
      const atlas = await deposit("tree.zip", makeZip(source));
      const tree = await atlas.open();
      expect(tree.directories).toEqual([".hold"]);
      expect(tree.files.map(file => file.path)).toEqual(Object.keys(source).filter(path => !path.endsWith("/")));
      expect(await atlas.text("build/.credential.key")).toBe("example");
    });

    it.each(["7zip", "gnutar", "pax"])("reads long nested names from a %s writer", async format => {
      const atlas = await deposit(format === "7zip" ? "tiles.7z" : "tiles.tar", await pack(format));
      const tree = await atlas.open();
      expect(tree.directories).toContain("blank");
      const order = format === "7zip" ? ["index.html", sheet] : [sheet, "index.html"];
      expect(tree.files.map(file => file.path)).toEqual(order);
      expect(await atlas.text(sheet)).toBe("east");
    });

    it.each(["multiple_files_solid", "stored"])("retains a RAR5 download with %s data", async kind => {
      const atlas = await deposit("survey.rar", await rar(kind));
      expect((await atlas.open()).files.length).toBeGreaterThan(0);
    });

    it("accepts a TAR whose sole member begins with PK", async () => {
      const file = await deposit("lake.tar", tarFixture([{ name: "PK-shore.txt", content: "reeds" }]));
      expect((await file.open()).files).toEqual([{ path: "PK-shore.txt", size: 5 }]);
    });

    it.each(["tar", "tgz", "tar.gz"])("keeps member order after a leading root marker in %s", async extension => {
      const archive = await deposit("shore." + extension, tarFixture([
        { name: "./", type: "5" }, { name: "./.lake/", type: "5" }, { name: "./.lake/index.html", content: "water" },
        { name: "./dry/", type: "5" }, { name: "./.pin" }, { name: "./岸.txt", content: "east" },
      ], extension !== "tar"));
      const tree = await archive.open();
      expect(tree.archive?.format).toBe(extension === "tar" ? "tar" : "tar.gz");
      expect(tree.directories).toEqual([".lake", "dry"]);
      expect(tree.files.map(file => file.path)).toEqual([".lake/index.html", ".pin", "岸.txt"]);
    });

    it.each(["tgz", "tar", "tar.gz"])("recognizes %s despite a ZIP-like first name", async extension => {
      const atlas = await deposit("basin." + extension, tarFixture([
        { name: "PK-water" }, { name: "./", type: "5" }, { name: "./.lake/", type: "5" },
        { name: "./.lake/index.html", content: "water" }, { name: "./岸.txt", content: "east" }, { name: "./.pin" }, { name: "./dry/", type: "5" },
      ], extension !== "tar"));
      const tree = await atlas.open();
      expect(tree.archive?.format).toBe(extension === "tar" ? "tar" : "tar.gz");
      expect(tree.directories).toEqual([".lake", "dry"]);
      expect(tree.files.map(file => file.path)).toEqual(["PK-water", ".lake/index.html", "岸.txt", ".pin"]);
      expect(await atlas.text("岸.txt")).toBe("east");
    });
  });

  describe("Refusals before a preview is stored", () => {
    async function refuses(name: string, bytes: Uint8Array, reason = /./) {
      const { upload } = await deposit(name, bytes);
      const store = getUploads("package");
      const writes = vi.spyOn(store, "writeStreamToVersion");
      await expect(preparePackage(upload)).rejects.toThrow(reason);
      expect(writes).not.toHaveBeenCalled();
    }

    it.each(["encrypted", "symlink"])("refuses the %s RAR5 fixture", async kind => {
      await refuses("roads.rar", await rar(kind));
    });

    it.each(["1", "2", "3", "4", "6"])("refuses a TAR link or special device of type %s", async type => {
      await refuses("map.tar", tarFixture([{ name: "feature", type, link: "river" }]));
    });
    it.each(["/canal", "../ridge", "city/../../outside", ".artifact-package/original"])("blocks TAR member %s", async name => {
      await refuses("map.tgz", tarFixture([{ name }], true));
    });
    it.each(["../escape", "/absolute", ".artifact-package/original", "a/../../escape"])("rejects a nonempty TAR file at %s", async name => {
      await refuses("map.tgz", tarFixture([{ name, content: "bad" }], true));
    });
    it("blocks a ZIP member outside the tree", () => refuses("map.zip", makeZip({ "../ridge": "x" })));
    it("rejects split ZIP records", () => {
      const bytes = Buffer.from(makeZip({ a: "1" }));
      bytes.writeUInt16LE(1, bytes.length - 18);
      return refuses("vol.zip", bytes, /Multi-volume/);
    });
    it("rejects a ZIP64 directory offset", () => {
      const bytes = Buffer.from(makeZip({ a: "1" }));
      bytes.writeUInt32LE(0xffffffff, bytes.length - 6);
      return refuses("atlas.zip", bytes, /ZIP64/);
    });

    const tar = tarFixture([{ name: "island", content: "solid ground" }]);
    const gz = gzipSync(tar);
    it.each([
      ["missing signature", "a.zip", Buffer.from("not a zip")],
      ["missing directory", "a.zip", Buffer.from("PK short")],
      ["raw TAR named as gzip", "a.tgz", tar],
      ["gzip named as TAR", "a.tar", gz],
      ["gzip with no TAR", "a.tar.gz", gzipSync("letters")],
      ["compressed ZIP", "a.tar.gz", gzipSync(makeZip({ a: "1" }))],
      ["TAR checksum", "a.tar", flip(tar, 2)],
      ["gzip checksum", "a.tgz", flip(gz, gz.length - 8)],
      ["missing gzip footer", "a.tgz", gz.subarray(0, -4)],
      ["short TAR payload", "a.tar", tar.subarray(0, 515)],
      ["no entries", "a.tar", tarFixture([])],
      ["repeated name", "a.tar", tarFixture([{ name: "bay" }, { name: "bay" }])],
      ["file as parent", "a.tar", tarFixture([{ name: "bay" }, { name: "bay/pier" }])],
    ] as const)("rejects %s", async (_, name, bytes) => refuses(name, bytes));

    it.each(["", "solid ground"])("limits padding with a small payload (%j)", async content => {
      vi.stubEnv("RESLOPE_MAX_FILES", "1");
      vi.stubEnv("RESLOPE_MAX_BYTES", "4096");
      const small = tarFixture([{ name: "tiny.txt", content }]);
      await refuses("map.tgz", gzipSync(Buffer.concat([small, Buffer.alloc(2 * 1024 * 1024)])), /container size limit/);
    });
    it("checks the file count on retry after the ZIP exceeded the byte limit", async () => {
      const { upload } = await deposit("pair.zip", makeZip({ a: "x".repeat(4096), b: "y".repeat(4096) }));
      vi.stubEnv("RESLOPE_MAX_BYTES", "5000");
      await expect(preparePackage(upload)).rejects.toThrow();
      vi.stubEnv("RESLOPE_MAX_BYTES", "300000000");
      vi.stubEnv("RESLOPE_MAX_FILES", "1");
      await expect(preparePackage(upload)).rejects.toThrow(/Too many files/);
    });
    it.each(["zip", "tgz"])("counts the expanded payload of a %s", async ext => {
      const data = "x".repeat(4096);
      vi.stubEnv("RESLOPE_MAX_BYTES", ext === "zip" ? "5000" : "4096");
      await refuses("map." + ext, ext === "zip" ? makeZip({ a: data, b: data }) :
        tarFixture([{ name: "a", content: data + data }], true));
    });
  });

  it("releases a reader even if most of its output was never consumed", async () => {
    vi.stubEnv("RESLOPE_MAX_FILES", "1");
    const data = "x".repeat(300_000);
    const { upload } = await deposit("pair.zip", makeZip({ x: data, y: data }));
    for (let n = 0; n < 3; n++) await expect(preparePackage(upload)).rejects.toThrow(/Too many files/);
    vi.unstubAllEnvs();
    const single = await deposit("single.zip", makeZip({ "ok.txt": "ready" }));
    expect((await single.open()).files).toEqual([{ path: "ok.txt", size: 5 }]);
  }, 10_000);

  it.each([2, 3])("finishes extraction before filling %i upload slots", async slots => {
    vi.stubEnv("RESLOPE_PACKAGE_UPLOAD_CONCURRENCY", String(slots));
    const tiles = Object.fromEntries(Array.from({ length: 12 }, (_, n) => ["tile-" + n, String(n)]));
    const { upload } = await deposit("tiles.zip", makeZip(tiles));
    const store = getUploads("package"), write = store.writeStreamToVersion.bind(store);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let active = 0, peak = 0;
    vi.spyOn(store, "writeStreamToVersion").mockImplementation(async (...args) => {
      peak = Math.max(++active, peak);
      if (active === slots) release();
      try { await gate; return await write(...args); }
      finally { active--; }
    });
    const stages: string[] = [];
    const timer = setTimeout(release, 1000);
    try {
      const result = await preparePackage(upload, "en", async event => { stages.push(event.stage); });
      expect(result.files).toHaveLength(12);
      expect(stages.at(-1)).toBe("publishing");
      expect([...new Set(stages)]).toEqual(["validating", "extracting", "uploading_preview_files", "publishing"]);
      expect(peak).toBe(slots);
    } finally { clearTimeout(timer); }
  });
});
