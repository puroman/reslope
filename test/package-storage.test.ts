import { afterEach, describe, expect, it } from "vitest";
import { __resetStorageForTests, getPublisher, storageKey } from "@/lib/storage";
import { u8 } from "./helpers";

afterEach(__resetStorageForTests);

const revision = ["atlas", "printed"] as const;
const contents = u8("ink and paper");
const names = [".git/config", "node_modules/map/style.css"];

describe.each(names)("A package containing %s", name => {
  it("addresses the same bytes by key, whole file and range", async () => {
    const store = getPublisher("package");
    await store.writeFileToVersion(...revision, name, contents);
    expect(storageKey(...revision, name, "package")).toBe("sites/atlas/printed/" + name);
    expect(await store.sizeOf(...revision, name)).toBe(contents.length);
    expect(Buffer.from(await store.read(...revision, name))).toEqual(Buffer.from(contents));
    const slice = await store.readRange(...revision, name, 4, 6);
    expect(slice.total).toBe(contents.length);
    expect(Buffer.from(slice.bytes).toString()).toBe("and");
  });

  it("does not make that file readable as a website resource", async () => {
    await getPublisher("package").writeFileToVersion(...revision, name, contents);
    await expect(getPublisher().read(...revision, name)).rejects.toThrow(/unsafe relative path/);
  });

  it("does not change which files a website may write", async () => {
    await expect(getPublisher().writeFileToVersion(...revision, name, contents)).rejects.toThrow(/unsafe relative path/);
  });
});

it("copies both kinds of reserved website names into the next package version", async () => {
  const store = getPublisher("package");
  for (const name of names) await store.writeFileToVersion(...revision, name, contents);
  await store.copyVersionTree(...revision, "reprint");
  expect(await store.list("atlas", "reprint")).toEqual(names);
});

const refused = ["../escape", "/etc/passwd", "a/../../b", "a\0b", "C:/windows", "a/./b"];

it("copies package entries without changing the rules for either publisher", async () => {
  const archive = getPublisher("package");
  const web = getPublisher();
  const source = ["site_pkg", "ver_pkg"] as const;

  async function addEntry(path: string) {
    await archive.writeFileToVersion(...source, path, u8("data"));
    const whole = await archive.read(...source, path);
    const prefix = await archive.readRange(...source, path, 0, 1);
    expect({
      text: Buffer.from(whole).toString(),
      start: Buffer.from(prefix.bytes).toString(),
      total: prefix.total,
      size: await archive.sizeOf(...source, path),
    }).toEqual({ text: "data", start: "da", total: 4, size: 4 });

    await expect(web.read(...source, path)).rejects.toThrow(/unsafe relative path/);
    await expect(web.writeFileToVersion("site_old", "ver_old", path, u8("x"))).rejects.toThrow(/unsafe relative path/);
    return storageKey(...source, path, "package");
  }

  expect(await addEntry(".git/config")).toBe("sites/site_pkg/ver_pkg/.git/config");
  expect(await addEntry("node_modules/lib/app.js")).toBe("sites/site_pkg/ver_pkg/node_modules/lib/app.js");
  await archive.copyVersionTree(...source, "ver_copy");
  expect(await archive.list("site_pkg", "ver_copy")).toEqual([".git/config", "node_modules/lib/app.js"]);

  for (const path of refused) {
    const attempt = archive.writeFileToVersion(...source, path, u8("x"));
    await expect(attempt, JSON.stringify(path)).rejects.toThrow(/relative path/);
  }
});

it.each([...refused, "../loose", "maps/../../loose", "/tmp/loose", "D:/loose", "key\0.txt", "maps/./key", "maps//key",
  "maps\\..\\key", "x".repeat(256), "road/".repeat(210) + "key"])("refuses package write to %s", async path => {
  await expect(getPublisher("package").writeFileToVersion(...revision, path, contents)).rejects.toThrow(/relative path/);
});
