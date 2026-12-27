import { z } from "zod";
import { limits } from "../config";
import { BadRequestError } from "../errors";
import { checkLength, overflow } from "../requests/limits";
import { folderPaths, formFlag, jsonFiles } from "../requests/upload";
import type { UploadInput } from "../types";
import { capabilityField, multipartCapabilities } from "../version-capabilities";

export const assertContentLengthWithinLimit = (request: Request) =>
  checkLength(request.headers.get("content-length"), limits.inlineUploadMaxBytes);

export async function readRequestBytes(request: Request, max: number) {
  if (!request.body) return Buffer.alloc(0);
  const stream = request.body.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await stream.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > max) throw overflow(max, limits.inlineUploadMaxBytes);
      parts.push(chunk.value);
    }
  } catch (failure) {
    // A slow sender must not hold up the rejection.
    void stream.cancel().catch(() => {});
    throw failure;
  } finally { stream.releaseLock(); }
  return Buffer.concat(parts, bytes);
}

export async function readBodyWithinUploadLimit(input: Request, max = limits.inlineUploadMaxBytes) {
  checkLength(input.headers.get("content-length"), max, limits.inlineUploadMaxBytes);
  const headers = { "content-type": input.headers.get("content-type") ?? "" };
  return new Response(await readRequestBytes(input, max), { headers });
}

/** For requests that may come without a body. A body that is there must be JSON, or what it asks for would be lost without a word. */
export async function readOptionalJson(input: Request | Response): Promise<unknown> {
  const text = await input.text();
  return text.trim() ? JSON.parse(text) : {};
}

/** `start` in the address says who can open a new artifact. A field that says it too must not get lost without a word. */
export function assertOneAccess({ url }: Request, visibility: unknown) {
  if (visibility !== undefined && new URL(url).searchParams.has("start")) throw new BadRequestError("Send either visibility or start");
}

const version = z.object({ official: z.boolean().optional(), draft: z.boolean().optional(), capabilities: capabilityField });
const bytesOf = async (file: File) => new Uint8Array(await file.arrayBuffer());

async function formFiles(fields: FormData): Promise<UploadInput> {
  const field = (key: string) => {
    const value = fields.get(key);
    return typeof value === "string" ? value : undefined;
  };
  const mode = field("mode"), title = field("title") || undefined;
  if (mode === "paste") return { mode, html: field("html") ?? "", title };
  if (mode === "file" || mode === "zip") {
    const file = fields.get("file");
    if (!(file instanceof File)) throw new BadRequestError(mode + " mode requires a `file` field");
    const bytes = await bytesOf(file);
    return mode === "zip" ? { mode, bytes, title } : { mode, filename: file.name, bytes, title };
  }
  if (mode !== "folder") throw new BadRequestError("Unknown or missing mode: " + (mode ?? "(none)"));
  const parts = fields.getAll("files").filter(value => value instanceof File);
  const paths = folderPaths(parts.map(file => file.name), fields.getAll("paths").filter(value => typeof value === "string"));
  const files = [];
  for (const [i, part] of parts.entries()) files.push({ relpath: paths[i], bytes: await bytesOf(part) });
  return { mode, files, title };
}

export async function parseUploadInput(input: Request): Promise<UploadInput> {
  const type = input.headers.get("content-type") ?? "";
  const json = type.includes("application/json");
  if (!json && !type.includes("multipart/form-data"))
    throw new BadRequestError("Unsupported Content-Type: application/json or multipart/form-data is required");
  const body = await readBodyWithinUploadLimit(input);
  if (json) {
    const data = await body.json();
    assertOneAccess(input, data?.visibility);
    const flags = version.parse(data);
    return { ...jsonFiles(data), ...flags };
  }
  const fields = await body.formData();
  assertOneAccess(input, fields.get("visibility") ?? undefined);
  const official = formFlag("official", fields.get("official")) ?? false;
  const draft = formFlag("draft", fields.get("draft"));
  const capabilities = multipartCapabilities(fields);
  return { ...await formFiles(fields), official, draft, capabilities };
}
