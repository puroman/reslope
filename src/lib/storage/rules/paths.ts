import { BadRequestError } from "@/lib/errors";

export type StoragePathMode = "package" | "website";
export const DATA_GENERATIONS_DIR = "_data";

export function safeRelativePath(input: string, mode: StoragePathMode = "website") {
  const name = input.normalize("NFC").replace(/\\/g, "/").replace(/^\.\//, "");
  const drive = mode === "package" && /^[a-z]:/i.test(name);
  if (drive || !name || name[0] === "/" || /[\x00-\x1f\x7f]/.test(name)) {
    throw new BadRequestError(`invalid relative path: ${input}`);
  }
  if (Buffer.byteLength(name) > 1024) throw new BadRequestError(`relative path is too long: ${input}`);
  for (const component of name.split("/")) {
    const blocked = mode === "website" && [".git", "node_modules"].includes(component.toLowerCase());
    if (blocked || !component || component === "." || component === ".." || Buffer.byteLength(component) > 255) {
      throw new BadRequestError(`unsafe relative path: ${input}`);
    }
  }
  return name;
}

export function safeStorageSegment(id: string) {
  if (safeRelativePath(id, "package") !== id || id.includes("/")) throw new BadRequestError(`invalid storage id: ${id}`);
  return id;
}

export function safeVersionId(id: string) {
  if (safeStorageSegment(id).toLowerCase() === DATA_GENERATIONS_DIR) throw new BadRequestError("reserved version id");
  return id;
}

export const sitePrefix = (site: string, root = "sites") => root + "/" + safeStorageSegment(site) + "/";
export const treePrefix = (site: string, version: string, root?: string) => sitePrefix(site, root) + safeVersionId(version) + "/";
export const storageKey = (site: string, version: string, path: string, mode?: StoragePathMode) =>
  treePrefix(site, version) + safeRelativePath(path, mode);
export const snapshots = (site: string) => sitePrefix(site) + DATA_GENERATIONS_DIR + "/";
export const snapshotName = (name: string) => name.length <= 255 && /^(?:0|[1-9]\d*)-[\w-]+\.sqlite$/.test(name);

export function dataGenerationFilename(site: string, key: string) {
  const dir = snapshots(site);
  if (safeRelativePath(key, "package") === key && key.startsWith(dir)) {
    const name = key.substring(dir.length);
    if (snapshotName(name)) return name;
  }
  throw new BadRequestError("invalid data generation key");
}

export function generationKey(site: string, number: number | bigint, id: string) {
  if (number < 0 || (typeof number === "number" && !Number.isSafeInteger(number))) {
    throw new BadRequestError("invalid data generation");
  }
  const key = snapshots(site) + number + "-" + id + ".sqlite";
  dataGenerationFilename(site, key);
  return key;
}
