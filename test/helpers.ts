import { access, readFile } from "node:fs/promises";
import { zipSync } from "fflate";
import type { AuditContext } from "@/lib/audit";
import { dataPath } from "@/lib/config";
import type { VersionConflict } from "@/lib/sites";
import type { UploadFile } from "@/lib/types";

export function testAudit(overrides: Partial<AuditContext> = {}): AuditContext {
  const actor: AuditContext["actor"] = { kind: "legacy-token", userId: null, anonId: null };
  return { actor, method: "api", ip: null, userAgent: null, ...overrides };
}

export function committed<T extends object>(result: T | VersionConflict | null | undefined): T {
  if (result && !("conflict" in result)) return result;
  const detail = result ? "a conflict on " + (result as VersionConflict).currentVersionId : "null";
  throw new Error("expected a committed result, got " + detail);
}

export function versionFilePath(siteId: string, versionId: string, relpath: string): string {
  return dataPath("sites", siteId, versionId, relpath);
}

export async function readVersionFile(siteId: string, versionId: string, relpath: string): Promise<string> {
  const file = versionFilePath(siteId, versionId, relpath);
  return readFile(file, { encoding: "utf8" });
}

export async function exists(target: string): Promise<boolean> {
  return access(target).then(() => true, () => false);
}

// Unlike TextEncoder, Buffer refuses a missing text instead of making an empty file.
export function u8(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "utf8"));
}

export function folderFiles(map: Record<string, string>): UploadFile[] {
  return Object.entries(map).map(([relpath, text]) => ({ relpath, bytes: u8(text) }));
}

export function makeZip(map: Record<string, string>): Uint8Array {
  const files = folderFiles(map).map(({ relpath, bytes }) => [relpath, bytes] as const);
  return zipSync(Object.fromEntries(files));
}

export function minimalPdf(text: string): Uint8Array {
  const label = text.replace(/[\\()]/g, "\\$&");
  const draw = `BT /F1 18 Tf 40 700 Td (${label}) Tj ET`;
  let pdf = "%PDF-1.4\n";
  const references = ["0000000000 65535 f "];
  function object(value: string) {
    const id = references.length;
    references.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += [id + " 0 obj", value, "endobj", ""].join("\n");
  }

  object("<< /Type /Catalog /Pages 2 0 R >>");
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>");
  object(["<< /Length " + draw.length + " >>", "stream", draw, "endstream"].join("\n"));
  object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  const size = references.length;
  return u8(pdf + [
    "xref", "0 " + size, ...references,
    "trailer", "<< /Size " + size + " /Root 1 0 R >>", "startxref", pdf.length, "%%EOF", "",
  ].join("\n"));
}
