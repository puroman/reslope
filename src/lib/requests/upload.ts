import { z } from "zod";
import { BadRequestError } from "../errors";
import type { UploadInput } from "../types";

const text = z.string(), optional = text.optional();
const paste = z.object({ mode: z.literal("paste"), html: text, title: optional });
const file = z.object({ mode: z.literal("file"), filename: text, content: optional, base64: optional, title: optional })
  .refine(({ content, base64 }) => Number(content !== undefined) + Number(base64 !== undefined) === 1,
    { message: "file mode requires exactly one of content (text) or base64 (binary)" });
const folder = z.object({ mode: z.literal("folder"), files: z.array(z.object({ path: text, content: text })).min(1), title: optional });
const zip = z.object({ mode: z.literal("zip"), base64: text, title: optional });
const upload = z.discriminatedUnion("mode", [paste, file, folder, zip]);
const decode = (value: string, encoding: "utf8" | "base64" = "utf8") => new Uint8Array(Buffer.from(value, encoding));

export function jsonFiles(input: unknown): UploadInput {
  const data = upload.parse(input);
  const { title } = data;
  if (data.mode === "paste") return { mode: data.mode, html: data.html, title };
  if (data.mode === "folder") {
    const files = data.files.map(({ path, content }) => ({ relpath: path, bytes: decode(content) }));
    return { mode: data.mode, files, title };
  }
  if (data.mode === "zip") return { mode: data.mode, bytes: decode(data.base64, "base64"), title };
  const bytes = data.content === undefined ? decode(data.base64!, "base64") : decode(data.content);
  return { mode: data.mode, filename: data.filename, bytes, title };
}

export function formFlag(name: string, field: unknown) {
  if (field === null) return undefined;
  if (field === "true" || field === "false") return field === "true";
  throw new BadRequestError(name + " must be true or false");
}

export function folderPaths(names: string[], paths: string[]) {
  if (!names.length) throw new BadRequestError("folder mode requires one or more `files` fields");
  return paths.length === names.length ? paths : names;
}
