import { isDeepStrictEqual } from "node:util";
import type { ReslopeClient } from "./client.js";
import {
  DATA_BATCH_MAX_BYTES, DATA_BATCH_MAX_WRITES, MAX_DOCUMENT_BYTES,
  type DataObject, type DataPage, type DataSet, type DataWriteResult,
} from "./data-contract.js";
import { t } from "./i18n.js";

export function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text, (_key, value: unknown) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new RangeError();
      return Object.is(value, -0) ? 0 : value;
    });
  } catch (error) {
    if (error instanceof RangeError) throw new Error(t("{label} contains a number or value outside the supported range.", { label }));
    throw new Error(t("{label} must contain valid JSON.", { label }));
  }
}

export function dataObject(input: unknown, label: string): DataObject {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(t("{label} must be a JSON object.", { label }));
  }
  function checkDepth(value: unknown, depth: number) {
    if (value === null || typeof value !== "object") return;
    if (depth > 32) throw new Error(t("{label} exceeds the 32-level document depth limit.", { label }));
    for (const child of Object.values(value)) checkDepth(child, depth + 1);
  }
  checkDepth(input, 1);
  return input as DataObject;
}

type ImportRow = { path: string; data: DataObject };

export function parseImport(text: string, collection: string, idField: string): ImportRow[] {
  if (!idField) throw new Error(t("--id-field must name a field."));
  const trimmed = text.trimStart();
  const rows = new Map<string, ImportRow>();
  const add = (input: unknown, label: string) => {
    const data = dataObject(input, label);
    const raw = Object.hasOwn(data, idField) ? data[idField] : undefined;
    const id = typeof raw === "string" || Number.isSafeInteger(raw) ? String(raw) : "";
    if (!id || id.length > 200 || /[^A-Za-z0-9_.~:@+-]/.test(id) || id === "." || id === "..") {
      throw new Error(t("{label}: {field} must be a valid data ID (a path segment or safe integer).", {
        label, field: JSON.stringify(idField),
      }));
    }
    if (rows.has(id)) throw new Error(t("{label}: duplicate document ID {id}.", { label, id }));
    if (Buffer.byteLength(JSON.stringify(data)) > MAX_DOCUMENT_BYTES) {
      throw new Error(t("{label} exceeds the 256 KiB document body limit.", { label }));
    }
    const path = `${collection}/${id}`;
    if (Buffer.byteLength(path) > 1000) throw new Error(t("{label} exceeds the 1,000-byte data path limit.", { label }));
    rows.set(id, { path, data });
  };
  if (trimmed.startsWith("[")) {
    const array = parseJson(trimmed, t("Import file")) as unknown[];
    array.forEach((row, index) => add(row, t("Row {row}", { row: index + 1 })));
  } else {
    text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      const label = t("Line {line}", { line: index + 1 });
      add(parseJson(line, label), label);
    });
  }
  return [...rows.values()];
}

export function batchImport(writes: DataSet[]): DataSet[][] {
  const envelope = Buffer.byteLength(JSON.stringify({ action: "batch", writes: [] }));
  const batches: DataSet[][] = [];
  let current: DataSet[] = [];
  let size = envelope;
  for (const write of writes) {
    const bytes = Buffer.byteLength(JSON.stringify(write));
    if (bytes + envelope > DATA_BATCH_MAX_BYTES) throw new Error(t("Write for {path} exceeds the 1 MiB batch limit.", { path: write.path }));
    if (current.length >= DATA_BATCH_MAX_WRITES || size + bytes + Number(current.length > 0) > DATA_BATCH_MAX_BYTES) {
      batches.push(current);
      current = [];
      size = envelope;
    }
    size += bytes + Number(current.length > 0);
    current.push(write);
  }
  if (current.length) batches.push(current);
  return batches;
}

export type ImportResult = {
  rows: number;
  unchanged: number;
  written: number;
  batches: DataWriteResult[];
  unconfirmed_batch?: number;
};

export async function importData(
  client: ReslopeClient, slug: string, collection: string, rows: ImportRow[], versionId: string | undefined,
  report: (result: ImportResult) => void,
): Promise<void> {
  const result: ImportResult = { rows: rows.length, unchanged: 0, written: 0, batches: [] };
  if (!rows.length) { report(result); return; }

  const requested = new Set(rows.map(row => row.path));
  const existing = new Map<string, { data: DataObject; version: number }>();
  let cursor: string | null = null;
  do {
    const page: DataPage = await client.dataRead(slug, { action: "list", path: collection, limit: 100, cursor: cursor ?? undefined }, versionId);
    for (const doc of page.documents) {
      if (requested.has(doc.path)) existing.set(doc.path, doc);
    }
    cursor = page.cursor;
  } while (cursor && existing.size < requested.size);

  const writes: DataSet[] = [];
  for (const { path, data } of rows) {
    const doc = existing.get(path);
    if (doc && isDeepStrictEqual(doc.data, data)) {
      result.unchanged++;
      continue;
    }
    writes.push({ action: "set", path, data, if_version: doc?.version });
  }
  const batches = batchImport(writes);
  for (const batch of batches) {
    let confirmed: DataWriteResult;
    try {
      confirmed = await client.dataWrite(slug, { action: "batch", writes: batch }, { versionId });
    } catch (error) {
      result.unconfirmed_batch = result.batches.length + 1;
      report(result);
      throw error;
    }
    result.batches.push(confirmed);
    result.written += confirmed.writes.length;
  }
  report(result);
}
