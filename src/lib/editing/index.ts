import { BadRequestError } from "@/lib/errors";

/** `batch` writes several files, `patch` replaces passages in one, `file` writes one, `capabilities` writes none. */
export type EditMode = "batch" | "patch" | "file" | "capabilities";
export interface FileChange {
  path: string;
  content: string;
  /** The SHA-256 of the file this change replaces. */
  ifMatch?: string;
}
interface Edit {
  files?: readonly FileChange[];
  edits?: unknown;
  content?: string;
  path?: string;
}
export interface EditedTree {
  kind: "single" | "folder" | "document";
  entry: string;
  /** Checks a path the caller sent and returns the path it names. */
  toPath(path: string): string;
}

export function editMode(edit: Edit): EditMode {
  if (edit.files) return "batch";
  if (edit.edits) return "patch";
  return edit.content === undefined ? "capabilities" : "file";
}

/**
 * Whether the edit still applies to the current version. Only a whole-file write may name no
 * version: every other edit builds on content the caller has read.
 */
export function editApplies(
  mode: EditMode, site: { kind: EditedTree["kind"]; currentVersionId: string }, expected: string | undefined, base: string | undefined,
): boolean {
  if ((mode === "patch" || mode === "capabilities") && (!expected || base)) {
    throw new BadRequestError(`${mode === "patch" ? "Patch" : "Capabilities-only"} edits require the current expected version`);
  }
  const current = site.currentVersionId === expected;
  if (mode === "patch" && !current) return false;
  if (site.kind === "document" && mode !== "capabilities") {
    throw new BadRequestError("Document sites cannot be edited online; re-upload the whole file with POST /api/v1/artifacts/<slug>/versions to publish a new version");
  }
  if (mode === "batch" && (!expected || (base && base !== expected))) {
    throw new BadRequestError("Batch edits require the expected version as their base");
  }
  return mode === "file" || current;
}

export function batchChanges(files: readonly FileChange[], tree: EditedTree, maxFiles: number): FileChange[] {
  const changes = files.map(file => ({ ...file, path: tree.toPath(file.path) }));
  const paths = new Set(changes.map(change => change.path));
  if (!changes.length || changes.length > maxFiles || paths.size < changes.length) {
    throw new BadRequestError("Invalid number of files or duplicate file paths");
  }
  if (tree.kind === "single" && (changes.length > 1 || !paths.has(tree.entry))) {
    throw new BadRequestError("A single-file edit must target its entry file");
  }
  return changes;
}

export function patchedPath(path: string, tree: EditedTree): string {
  const target = tree.toPath(path);
  if (tree.kind === "single" && target !== tree.entry) throw new BadRequestError("A single-file patch must target its entry file");
  return target;
}

export function fileChange({ path, content }: Edit, tree: EditedTree): FileChange {
  if (typeof content !== "string") throw new BadRequestError("Editing a site requires a content field");
  if (tree.kind === "single") return { path: tree.entry, content };
  if (typeof path !== "string") throw new BadRequestError("Editing a folder site requires path and content fields");
  return { path: tree.toPath(path), content };
}

const megabytes = (bytes: number) => Math.round(bytes / 1048576);

export function assertEditedSize(size: { fileCount: number; byteSize: number }, limits: { maxFiles: number; maxBytes: number }): void {
  if (size.byteSize <= limits.maxBytes && size.fileCount <= limits.maxFiles) return;
  throw new BadRequestError(`The site is too large after this edit: ${size.fileCount} files, ${megabytes(size.byteSize)}MB in total, over the per-site limit (${megabytes(limits.maxBytes)}MB / ${limits.maxFiles} files)`);
}
