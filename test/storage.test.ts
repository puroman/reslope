import { symlink } from "node:fs/promises";
import { dataPath } from "@/lib/config";
import { afterEach, describe, expect, it } from "vitest";
import { getStorage, getPublisher, getCleanup, storageKey, __resetStorageForTests } from "@/lib/storage";
import { u8 } from "./helpers";

afterEach(() => {
  delete process.env.RESLOPE_STORAGE_DRIVER;
  __resetStorageForTests();
});

describe("storageKey — path safety maps into the S3/COS key namespace", () => {
  it("builds a contained key for a normal relpath", () => {
    expect(storageKey("site_a", "ver_1", "assets/app.js")).toBe("sites/site_a/ver_1/assets/app.js");
    expect(storageKey("site_a", "ver_1", "index.html")).toBe("sites/site_a/ver_1/index.html");
  });

  it("rejects traversal / absolute / control-char / reserved segments (no key can escape the prefix)", () => {
    for (const bad of ["../secret", "a/../../b", "/etc/passwd", "a/../..", ".git/config", "node_modules/x", "a\0b"]) {
      expect(() => storageKey("site_a", "ver_1", bad), bad).toThrow();
    }
  });

  it("checks byte lengths after normalization and reserves snapshot directories", () => {
    const component = "é".repeat(127);
    expect(storageKey("s", "v", component.normalize("NFD"))).toBe("sites/s/v/" + component);
    expect(() => storageKey("s", "v", component + "é")).toThrow("unsafe relative path");
    expect(() => storageKey("s", "v", (component + "/").repeat(4) + "12345")).toThrow("relative path is too long");
    expect(() => storageKey("s", "_DaTa", "file")).toThrow("reserved version id");
    expect(() => storageKey("./s", "v", "file")).toThrow("invalid storage id");
  });

  it("normalizes backslashes and ./ the same way the filesystem guard does", () => {
    expect(storageKey("s", "v", "./a/b.css")).toBe("sites/s/v/a/b.css");
    expect(storageKey("s", "v", "a\\b.css")).toBe("sites/s/v/a/b.css");
  });
});

describe("getStorage — backend selection", () => {
  it("defaults to the local backend", () => {
    expect(getStorage()).toBeTruthy();
  });

  it("s3 driver requires its connection config", () => {
    process.env.RESLOPE_STORAGE_DRIVER = "s3";
    for (const k of ["RESLOPE_S3_ENDPOINT", "RESLOPE_S3_BUCKET", "RESLOPE_S3_ACCESS_KEY_ID", "RESLOPE_S3_SECRET_ACCESS_KEY"]) delete process.env[k];
    __resetStorageForTests();
    expect(() => getStorage()).toThrow(/RESLOPE_S3_/);
  });

  it("rejects an unknown driver", () => {
    process.env.RESLOPE_STORAGE_DRIVER = "gcs";
    __resetStorageForTests();
    expect(() => getStorage()).toThrow(/unknown/i);
  });
});

describe("Disk — write/read/list/measure/copy/remove round-trip", () => {
  const S = "site_store_test";
  const V1 = "ver_store_1";
  const V2 = "ver_store_2";

  it("round-trips a version through the interface", async () => {
    const storage = getPublisher();
    const files = [
      { relpath: "index.html", bytes: u8("<h1>hi</h1>") },
      { relpath: "assets/app.js", bytes: u8("console.log(1)") },
    ];
    const written = await storage.writeVersionFiles(S, V1, files);
    expect(written.fileCount).toBe(2);

    expect(await storage.stat(S, V1, "index.html")).toBe("file");
    expect(await storage.stat(S, V1, "assets")).toBe("directory");
    expect(await storage.stat(S, V1, "nope.txt")).toBe("missing");

    expect(Buffer.from(await storage.read(S, V1, "assets/app.js")).toString()).toBe("console.log(1)");
    expect(await storage.list(S, V1)).toEqual(["assets/app.js", "index.html"]);

    const measured = await storage.measureVersion(S, V1);
    expect(measured.fileCount).toBe(2);
    expect(measured.byteSize).toBe(files[0].bytes.byteLength + files[1].bytes.byteLength);

    await storage.copyVersionTree(S, V1, V2);
    expect(await storage.list(S, V2)).toEqual(["assets/app.js", "index.html"]);
    await storage.removeVersion(S, V1);
    expect(await storage.stat(S, V1, "index.html")).toBe("missing");
    await getCleanup().removeSite(S);
    expect(await storage.stat(S, V2, "index.html")).toBe("missing");
  });

  it("read/write re-apply the path guards", async () => {
    const storage = getPublisher();
    await expect(storage.read(S, V1, "../../../etc/passwd")).rejects.toThrow();
    await expect(storage.writeFileToVersion(S, V1, "../escape", u8("x"))).rejects.toThrow();
  });
});

it("refuses both full and range reads through a directory link into another version", async () => {
  const storage = getPublisher();
  const site = "site_link";
  try {
    for (const version of ["one", "two"]) await storage.writeFileToVersion(site, version, "file", u8(version));
    await symlink("../two", dataPath("sites", site, "one", "alias"));
    await expect(storage.read(site, "one", "alias/file")).rejects.toThrow("path escapes root");
    await expect(storage.readRange(site, "one", "alias/file", 0, 1)).rejects.toThrow("path escapes root");
  } finally {
    await getCleanup().removeSite(site);
  }
});
