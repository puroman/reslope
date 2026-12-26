import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { isSafePath, pickedFiles, type Picked } from "@reslope/ui/upload/core/files";

export type Ask = (address: string, init?: RequestInit) => Promise<{
  ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer>;
}>;
export interface Artifact {
  kind: "document" | "single" | "folder";
  title: string; description: string | null; details: { tags: string[] };
  permissions: { canEditContent: boolean }; version: { id: string };
}
export interface Version {
  id: string; number: number; createdAt: number; entry: string; capabilities: object;
  packageMeta?: { files: { size: number }[]; directories?: string[]; archive?: { name: string; size: number } };
}

export const artifact = (slug: string) => "/api/v1/artifacts/" + encodeURIComponent(slug);
const metadata = (slug: string) => artifact(slug) + "?view=metadata&controls=reader";
export async function read<T>(ask: Ask, path: string): Promise<T> {
  const answer = await ask(path);
  if (!answer.ok) throw Object.assign(new Error("Could not read artifact"), { status: answer.status });
  return await answer.json() as T;
}
export async function readSite(ask: Ask, slug: string) {
  const site = await read<Artifact>(ask, metadata(slug));
  if (!site?.version?.id || !site.kind || typeof site.permissions?.canEditContent !== "boolean" || !site.details)
    throw new Error("Missing artifact metadata");
  return site;
}
export async function history(ask: Ask, slug: string) {
  const result = await read<{ versions: Version[] }>(ask, artifact(slug) + "/versions");
  if (!Array.isArray(result?.versions)) throw new Error("Missing artifact versions");
  return result.versions;
}

export const digest = async (blob: Blob) => createHash("sha256").update(new Uint8Array(await blob.arrayBuffer())).digest("hex");

/** Compare the original files, excluding timestamps, ZIP framing and generated viewer pages. */
export async function contentOf(ask: Ask, slug: string, kind: Artifact["kind"], version: Version) {
  const { id, createdAt: lastModified, packageMeta, capabilities, entry } = version;
  const answer = await ask(artifact(slug) + "/download?version=" + encodeURIComponent(id));
  if (!answer.ok) throw Object.assign(new Error("Could not read version"), { status: answer.status });
  const bytes = new Uint8Array(await answer.arrayBuffer());
  function unpack(): Picked {
    const file = (name: string, data: Uint8Array) => new File([data as Uint8Array<ArrayBuffer>], name, { lastModified });
    if (packageMeta?.archive) return pickedFiles([file(packageMeta.archive.name, bytes)]);
    const zip = unzipSync(bytes), names = Object.keys(zip);
    if (kind === "document") {
      // A PDF uploaded in chunks stays at its original path.
      const original = names.find(path => path.startsWith("original/") && !path.endsWith("/")) ?? names.find(path => /\.pdf$/i.test(path));
      if (!original) throw new Error("Missing original document");
      return pickedFiles([file(original.split("/").pop()!, zip[original])]);
    }
    // A staged version can add files without changing the original single-page kind.
    if (kind === "single" && names.length === 1 && names[0] === entry) return pickedFiles([file(entry, zip[entry])]);
    const directories = names.filter(path => path.endsWith("/")).map(path => path.slice(0, -1));
    const files = names.filter(path => !path.endsWith("/")).map(path => ({ path, file: file(path.split("/").pop()!, zip[path]) }));
    return { files, folder: { directories, ...(!packageMeta && { site: true }) } };
  }
  const content = unpack(), hashes = [];
  for (const { path, file } of content.files) hashes.push([path, await digest(file)]);
  if (content.folder?.directories.some(path => !isSafePath(path))) throw new Error("Invalid directory");
  // Staging a single page can turn it into a one-file site.
  const folder = content.folder ?? { directories: [], site: true };
  const signature = createHash("sha256").update(JSON.stringify([entry, capabilities, folder, hashes.sort()])).digest("hex");
  return { content, capabilities, signature };
}
