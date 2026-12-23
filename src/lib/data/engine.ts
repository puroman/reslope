import { DatabaseSync } from "node:sqlite";
import { DATA_BATCH_MAX_BYTES, DATA_BATCH_MAX_WRITES, MAX_DOCUMENT_BYTES, parseCollectionPath, parseDocumentPath, validateDocumentBody, type JsonObject } from "@reslope/contracts/artifact-data";
import { compareRows, getSortValue, matches, mergeDocument, prepareQuery, type SortRow } from "@reslope/contracts/artifact-data-query";
import type { DocumentList, DocumentQuery } from "@reslope/contracts/artifact-data";
import { createQueryCursor, type CursorOptions } from "./query-cursor";

export type { DocumentList, DocumentPredicate, DocumentQuery } from "@reslope/contracts/artifact-data";

const DEFAULT_MAX_DOCUMENTS = 25_000;
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

type StringReplacement = { field: string; old: string; new: string };
type VersionGuard = { if_version?: number };
export type DocumentWriteContext = { updatedBy?: string; requireVersion?: boolean };
type WriteContext = DocumentWriteContext;
type WriteOptions = VersionGuard & WriteContext;
type EngineOptions = { maxDocuments?: number; maxBytes?: number; cursor?: CursorOptions; readOnly?: boolean };

export type DocumentWrite = VersionGuard & { path: string } & (
  | { action: "set" | "update"; data: unknown }
  | { action: "str_replace"; data: StringReplacement }
  | { action: "delete" }
);

export type DocumentAcquire = VersionGuard & { action: "acquire"; path: string; ttl_ms?: number; data?: unknown };
export type DocumentWriteResult = { path: string; version: number };

type DocumentRow = {
  body: string;
  version: number;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
};

export type DataDocument = Omit<DocumentRow, "body"> & { path: string; data: JsonObject };
export type DocumentPage = { documents: DataDocument[]; cursor: string | null };

type VisibilityFilter = { canRead?: (path: string) => boolean };
export type DocumentReadContext = VisibilityFilter & {
  cursorScope: string;
};

export type DescribeOptions = VisibilityFilter & {
  includeTotalBytes?: boolean;
};
export type DocumentDescription = {
  collections: { path: string; count: number }[];
  limits: { max_bytes: number; max_documents: number };
  total_bytes?: number;
};

type CollectionRow = DocumentRow & { id: string };
type PageRow = { row: CollectionRow; key: SortRow };

export class DocumentEngineError extends Error {
  constructor(
    readonly code: "invalid_argument" | "conflict" | "quota_exceeded",
    message: string,
    readonly currentVersion?: number | null,
    readonly documentPath?: string,
  ) {
    super(message);
    this.name = "DocumentEngineError";
  }
}

type PreparedWrite = {
  key: ReturnType<typeof parseDocumentPath>;
  ifVersion?: number;
} & (
  | { action: "set" | "update"; json: string }
  | { action: "str_replace"; replacement: StringReplacement }
  | { action: "delete" }
);
type PreparedAcquire = Pick<PreparedWrite, "key" | "ifVersion"> & {
  action: "acquire";
  ttlMs?: number;
  json?: string;
};

function invalidArgument(message: string): DocumentEngineError {
  return new DocumentEngineError("invalid_argument", message);
}

function bodyJson(body: unknown): string {
  try {
    return validateDocumentBody(body).json;
  } catch (error) {
    if (error instanceof RangeError) throw new DocumentEngineError("quota_exceeded", error.message);
    if (error instanceof TypeError) throw invalidArgument(error.message);
    throw error;
  }
}

function documentKey(path: unknown): ReturnType<typeof parseDocumentPath> {
  try {
    return parseDocumentPath(path);
  } catch (error) {
    if (error instanceof TypeError) throw invalidArgument(error.message);
    throw error;
  }
}

function readArguments(path: string, input: unknown, action: "list" | "query") {
  try {
    return { collection: parseCollectionPath(path).path, ...prepareQuery(input, action) };
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw invalidArgument(error.message);
    throw error;
  }
}

function toDocument(path: string, { body, ...metadata }: DocumentRow): DataDocument {
  return { path, data: JSON.parse(body) as JsonObject, ...metadata };
}

function insertPageRow(page: PageRow[], item: PageRow, capacity: number, direction: "asc" | "desc"): void {
  if (page.length === capacity && compareRows(item.key, page[capacity - 1].key, direction) >= 0) return;
  let low = 0;
  let high = page.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (compareRows(item.key, page[middle].key, direction) < 0) high = middle;
    else low = middle + 1;
  }
  page.splice(low, 0, item);
  if (page.length > capacity) page.pop();
}

function readFields(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object") throw invalidArgument("Write data must be an object.");
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) throw invalidArgument("Write data must be a plain object.");
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== "string" || !field?.enumerable || !Object.hasOwn(field, "value")) {
      throw invalidArgument("Write must contain only JSON data fields.");
    }
    fields[key] = field.value;
  }

  return fields;
}

function versionGuard(ifVersion: unknown): number | undefined {
  if (ifVersion !== undefined && (typeof ifVersion !== "number" || !Number.isSafeInteger(ifVersion) || ifVersion < 1)) {
    throw invalidArgument("if_version must be a positive safe integer.");
  }
  return ifVersion;
}

function prepareWrite(input: unknown): PreparedWrite {
  const fields = readFields(input);
  const { action, path, if_version, data } = fields;
  if (action !== "set" && action !== "update" && action !== "str_replace" && action !== "delete") {
    throw invalidArgument("Unknown document write action.");
  }
  const allowed = action === "delete" ? ["action", "path", "if_version"] : ["action", "path", "if_version", "data"];
  if (Object.keys(fields).some((key) => !allowed.includes(key))) throw invalidArgument("Unexpected write field.");
  const ifVersion = versionGuard(if_version);
  const key = documentKey(path);
  if (action === "delete") return { action, key, ifVersion };
  if (action === "str_replace") {
    const fields = readFields(data);
    const { field, old, new: replacement } = fields;
    if (Object.keys(fields).length !== 3 || typeof field !== "string" || typeof old !== "string"
      || old.length === 0 || typeof replacement !== "string") {
      throw invalidArgument("str_replace requires a field, a non-empty old string and a new string.");
    }
    if ([field, old, replacement].some((value) => value.length > MAX_DOCUMENT_BYTES)) {
      throw new DocumentEngineError("quota_exceeded", "str_replace argument exceeds the document size limit.");
    }
    return { action, key, ifVersion, replacement: { field, old, new: replacement } };
  }
  return { action, key, ifVersion, json: bodyJson(data) };
}

export function prepareDocumentAcquire(input: DocumentAcquire): PreparedAcquire {
  const fields = readFields(input);
  const { action, path, if_version, ttl_ms, data } = fields;
  if (action !== "acquire" || Object.keys(fields).some(key => !["action", "path", "if_version", "ttl_ms", "data"].includes(key))) {
    throw invalidArgument("Invalid document acquire operation.");
  }
  if (ttl_ms !== undefined && (typeof ttl_ms !== "number" || !Number.isFinite(ttl_ms))) {
    throw invalidArgument("ttl_ms must be a finite number.");
  }
  return {
    action, key: documentKey(path), ifVersion: versionGuard(if_version), ttlMs: ttl_ms,
    json: data === undefined ? undefined : bodyJson(data),
  };
}

function writeBytes(write: PreparedWrite): number {
  const { action, key, ifVersion } = write;
  const headerBytes = Buffer.byteLength(JSON.stringify({ action, path: key.path, if_version: ifVersion }));
  if (action === "delete") return headerBytes;
  const json = action === "str_replace" ? JSON.stringify(write.replacement) : write.json;
  return headerBytes + Buffer.byteLength(json) + ',"data":'.length;
}

export function measureDocumentWrite(input: DocumentWrite) {
  const write = prepareWrite(input);
  return { key: write.key, bytes: writeBytes(write) };
}

export function prepareDocumentBatch(writes: readonly DocumentWrite[]): PreparedWrite[] {
  if (!Array.isArray(writes) || writes.length > DATA_BATCH_MAX_WRITES) {
    throw invalidArgument(`Batch requires an array of at most ${DATA_BATCH_MAX_WRITES} writes.`);
  }
  if (writes.length === 0) return [];
  const prepared: PreparedWrite[] = [];
  let bytes = 2; // Array brackets.
  for (let index = 0; index < writes.length; index++) {
    const item = Object.getOwnPropertyDescriptor(writes, index);
    const write = prepareWrite(item && Object.hasOwn(item, "value") ? item.value : undefined);
    bytes += writeBytes(write) + (index === 0 ? 0 : 1);
    if (bytes > DATA_BATCH_MAX_BYTES) throw invalidArgument("Batch exceeds 1 MiB.");
    prepared.push(write);
  }
  return prepared;
}

function replaceString(body: JsonObject, { field, old, new: replacement }: StringReplacement): JsonObject {
  const value = Object.hasOwn(body, field) ? body[field] : undefined;
  if (typeof value !== "string") throw invalidArgument("str_replace requires an existing string field.");
  const first = value.indexOf(old);
  if (first === -1 || value.indexOf(old, first + 1) !== -1) {
    throw invalidArgument("str_replace requires exactly one match.");
  }
  return { ...body, [field]: value.slice(0, first) + replacement + value.slice(first + old.length) };
}

function limit(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) throw invalidArgument(`${name} must be a positive safe integer.`);
  return value;
}

export class DocumentEngine {
  readonly #db: DatabaseSync;
  readonly #maxDocuments: number;
  readonly #maxBytes: number;
  readonly #cursor: ReturnType<typeof createQueryCursor>;

  constructor(file: string | DatabaseSync, options: EngineOptions = {}) {
    this.#maxDocuments = limit(options.maxDocuments ?? DEFAULT_MAX_DOCUMENTS, "maxDocuments");
    this.#maxBytes = limit(options.maxBytes ?? DEFAULT_MAX_BYTES, "maxBytes");
    this.#cursor = createQueryCursor(options.cursor);
    this.#db = typeof file === "string" ? new DatabaseSync(file, { readOnly: options.readOnly }) : file;
    if (options.readOnly) return;
    try {
      this.#transaction(() => {
        const initialPages = this.#pageCount();
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS docs (
            collection TEXT NOT NULL,
            id TEXT NOT NULL,
            body TEXT NOT NULL,
            version INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            updated_by TEXT,
            lease_holder TEXT,
            lease_until INTEGER,
            PRIMARY KEY (collection, id)
          ) WITHOUT ROWID;
          CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          ) WITHOUT ROWID;
        `);
        this.#checkFileSize(initialPages);
      });
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  get(path: string): DataDocument | null {
    const key = documentKey(path);
    const row = this.#read(key);
    return row ? toDocument(key.path, row) : null;
  }

  list(path: string, options: DocumentList = {}, context?: DocumentReadContext): DocumentPage {
    return this.#page("list", path, options, context);
  }

  query(path: string, options: DocumentQuery = {}, context?: DocumentReadContext): DocumentPage {
    return this.#page("query", path, options, context);
  }

  describe({ canRead, includeTotalBytes = !canRead }: DescribeOptions = {}): DocumentDescription {
    return this.#transaction(() => {
      const counts = new Map<string, number>();
      const rows = this.#db.prepare("SELECT collection, id FROM docs ORDER BY collection, id").iterate() as
        Iterable<{ collection: string; id: string }>;
      for (const { collection, id } of rows) {
        if (canRead && !canRead(`${collection}/${id}`)) continue;
        counts.set(collection, (counts.get(collection) ?? 0) + 1);
      }
      const collections = Array.from(counts, ([path, count]) => ({ path, count }));
      const limits = { max_bytes: this.#maxBytes, max_documents: this.#maxDocuments };
      return includeTotalBytes ? { collections, limits, total_bytes: this.#fileBytes(this.#pageCount()) } : { collections, limits };
    }, "BEGIN");
  }

  *activity(canRead: (path: string) => boolean) {
    const hasDeletions = this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'data_deletions'").get();
    const rows = this.#db.prepare(`SELECT collection || '/' || id AS path, version, updated_at FROM docs
      ${hasDeletions ? "UNION ALL SELECT path, version, updated_at FROM data_deletions" : ""}
      ORDER BY path`).iterate();
    for (const { path, version, updated_at } of rows) {
      if (canRead(String(path))) yield [String(path), Number(version), Number(updated_at)] as const;
    }
  }

  *documents(canRead: (path: string) => boolean, collection?: string): IterableIterator<DataDocument> {
    const columns = "collection, id, body, version, created_at, updated_at, updated_by";
    const rows = collection === undefined
      ? this.#db.prepare(`SELECT ${columns} FROM docs ORDER BY collection, id`).iterate()
      : this.#db.prepare(`SELECT ${columns} FROM docs WHERE collection = ? ORDER BY id`).iterate(collection);
    for (const { collection, id, ...row } of rows as Iterable<CollectionRow & { collection: string }>) {
      const path = `${collection}/${id}`;
      if (canRead(path)) yield toDocument(path, row);
    }
  }

  #page(action: "list" | "query", path: string, options: DocumentQuery, context?: DocumentReadContext): DocumentPage {
    const { collection, cursor, limit, order, where } = readArguments(path, options, action);
    if (context && (typeof context.cursorScope !== "string" || !context.cursorScope)) {
      throw invalidArgument("A read context requires a cursor scope.");
    }
    const canRead = context?.canRead;
    const binding = JSON.stringify([action, collection, limit, order, where, context?.cursorScope, Boolean(canRead)]);
    return this.#transaction(() => {
      let anchor: SortRow | undefined;
      if (cursor !== undefined) {
        const key = this.#cursor.decode(binding, cursor);
        if (!key || (canRead && !canRead(`${collection}/${key.id}`))) {
          throw invalidArgument("Invalid or stale document cursor.");
        }
        const row = this.#read({ collection, id: key.id });
        if (!row || row.version !== key.version) throw invalidArgument("Invalid or stale document cursor.");
        anchor = { id: key.id, sort: order ? getSortValue(JSON.parse(row.body) as JsonObject, order.field) : undefined };
      }

      const page: PageRow[] = [];
      const rows = this.#db.prepare(`
        SELECT id, body, version, created_at, updated_at, updated_by
        FROM docs WHERE collection = ? AND id > ? ORDER BY id
      `).iterate(collection, order ? "" : anchor?.id ?? "") as Iterable<CollectionRow>;
      for (const row of rows) {
        if (canRead && !canRead(`${collection}/${row.id}`)) continue;
        const body = order || where.length ? JSON.parse(row.body) as JsonObject : undefined;
        if (body && !matches(body, where)) continue;

        if (order) {
          const key = { id: row.id, sort: getSortValue(body!, order.field) };
          if (anchor && compareRows(key, anchor, order.direction) <= 0) continue;
          insertPageRow(page, { row, key }, limit + 1, order.direction);
        } else {
          page.push({ row, key: { id: row.id, sort: undefined } });
          if (page.length > limit) break;
        }
      }
      const hasMore = page.length > limit;
      if (hasMore) page.pop();
      return {
        documents: page.map(({ row: { id, ...row } }) => toDocument(`${collection}/${id}`, row)),
        cursor: hasMore ? this.#cursor.encode(binding, page[page.length - 1].row) : null,
      };
    }, "BEGIN");
  }

  set(path: string, data: unknown, options?: WriteOptions): DocumentWriteResult {
    return this.#write({ action: "set", path, data, if_version: options?.if_version }, options);
  }

  update(path: string, data: unknown, options?: WriteOptions): DocumentWriteResult {
    return this.#write({ action: "update", path, data, if_version: options?.if_version }, options);
  }

  delete(path: string, options?: WriteOptions): DocumentWriteResult {
    return this.#write({ action: "delete", path, if_version: options?.if_version }, options);
  }

  str_replace(path: string, data: StringReplacement, options?: WriteOptions): DocumentWriteResult {
    return this.#write({ action: "str_replace", path, data, if_version: options?.if_version }, options);
  }

  batch(writes: readonly DocumentWrite[], context?: WriteContext): DocumentWriteResult[] {
    return this.applyPreparedBatch(prepareDocumentBatch(writes), context);
  }

  applyPreparedBatch(writes: readonly PreparedWrite[], context?: WriteContext): DocumentWriteResult[] {
    return writes.length ? this.#apply(writes, context) : [];
  }

  applyPreparedAcquire(write: PreparedAcquire, context: DocumentWriteContext): DocumentWriteResult | null {
    if (!context.updatedBy) throw invalidArgument("A lease requires a holder.");
    return this.#apply([write], context)[0];
  }

  #write(write: DocumentWrite, context?: WriteContext): DocumentWriteResult {
    return this.#apply([prepareWrite(write)], context)[0];
  }

  #read({ collection, id }: Pick<PreparedWrite["key"], "collection" | "id">): DocumentRow | undefined {
    return this.#db.prepare(`
      SELECT body, version, created_at, updated_at, updated_by FROM docs WHERE collection = ? AND id = ?
    `).get(collection, id) as DocumentRow | undefined;
  }

  #apply(writes: readonly PreparedWrite[], context?: WriteContext): DocumentWriteResult[];
  #apply(writes: readonly [PreparedAcquire], context: WriteContext): (DocumentWriteResult | null)[];
  #apply(writes: readonly (PreparedWrite | PreparedAcquire)[], context?: WriteContext): (DocumentWriteResult | null)[] {
    const updatedBy = context?.updatedBy ?? null;
    if (updatedBy !== null && (typeof updatedBy !== "string" || !updatedBy || updatedBy.includes("\0"))) {
      throw invalidArgument("updatedBy must be a non-empty string.");
    }

    return this.#transaction(() => {
      const previousHighWater = Number(this.#db.prepare("SELECT value FROM meta WHERE key = 'version_high_water'").get()?.value ?? 0);
      let highWater = previousHighWater;
      const initialPages = this.#pageCount();
      let documentsAdded = 0;
      const originalVersions = new Map<string, number | null>();
      const now = Date.now();

      const results = writes.map((write) => {
        const { action, key, ifVersion } = write;
        const { path, collection, id } = key;
        const current = this.#read(key);
        const currentVersion = current?.version ?? null;
        if (!originalVersions.has(path)) originalVersions.set(path, currentVersion);
        if (context?.requireVersion && current && ifVersion === undefined) {
          throw invalidArgument("if_version is required for existing documents.");
        }
        if (ifVersion !== undefined && ifVersion !== currentVersion) {
          throw new DocumentEngineError("conflict", "Document version does not match if_version.", originalVersions.get(path), path);
        }
        if (action === "acquire" && this.#db.prepare(`
          SELECT 1 FROM docs WHERE collection = ? AND id = ? AND lease_holder <> ? AND lease_until > ?
        `).get(collection, id, updatedBy, now)) return null;
        if (action !== "set" && action !== "acquire" && !current) throw invalidArgument("Document does not exist.");

        const version = (current?.version ?? highWater) + 1;
        if (!Number.isSafeInteger(version)) throw new DocumentEngineError("quota_exceeded", "Document versions are exhausted.");
        highWater = Math.max(highWater, version);

        if (action === "delete") {
          documentsAdded--;
          this.#db.prepare("DELETE FROM docs WHERE collection = ? AND id = ?").run(collection, id);
        } else {
          if (!current) documentsAdded++;
          let json: string;
          if (action === "set") {
            json = write.json;
          } else if (action === "acquire") {
            const body = current?.body ?? "{}";
            json = write.json === undefined ? body : bodyJson(mergeDocument(JSON.parse(body), JSON.parse(write.json)));
          } else {
            const body = JSON.parse(current!.body) as JsonObject;
            json = bodyJson(action === "str_replace"
              ? replaceString(body, write.replacement)
              : mergeDocument(body, JSON.parse(write.json) as JsonObject));
          }
          const leaseUntil = action === "acquire"
            ? now + Math.trunc(Math.max(1_000, Math.min(600_000, write.ttlMs ?? 30_000)))
            : null;
          this.#db.prepare(`
            INSERT INTO docs (collection, id, body, version, created_at, updated_at, updated_by, lease_holder, lease_until)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(collection, id) DO UPDATE SET
              body = excluded.body, version = excluded.version,
              updated_at = excluded.updated_at, updated_by = excluded.updated_by,
              lease_holder = COALESCE(excluded.lease_holder, docs.lease_holder),
              lease_until = COALESCE(excluded.lease_until, docs.lease_until)
          `).run(collection, id, json, version, current?.created_at ?? now, now, updatedBy,
            leaseUntil === null ? null : updatedBy, leaseUntil);
        }
        return { path, version };
      });

      if (highWater !== previousHighWater) {
        this.#db.prepare(`
          INSERT INTO meta (key, value) VALUES ('version_high_water', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run(String(highWater));
      }
      if (documentsAdded > 0) {
        const { count } = this.#db.prepare("SELECT count(*) AS count FROM docs").get()!;
        if (Number(count) > this.#maxDocuments) {
          throw new DocumentEngineError("quota_exceeded", "Artifact document limit exceeded.");
        }
      }
      this.#checkFileSize(initialPages);
      return results;
    });
  }

  #pageCount(): number {
    return Number(this.#db.prepare("PRAGMA page_count").get()?.page_count);
  }

  #checkFileSize(initialPages: number): void {
    const pages = this.#pageCount();
    if (pages <= initialPages) return;
    if (this.#fileBytes(pages) > this.#maxBytes) {
      throw new DocumentEngineError("quota_exceeded", "Artifact SQLite file size limit exceeded.");
    }
  }

  #fileBytes(pages: number): number {
    return pages * Number(this.#db.prepare("PRAGMA page_size").get()?.page_size);
  }

  #transaction<T>(run: () => T, begin: "BEGIN" | "BEGIN IMMEDIATE" = "BEGIN IMMEDIATE"): T {
    const nested = this.#db.isTransaction;
    this.#db.exec(nested ? "SAVEPOINT document_engine" : begin);
    try {
      const result = run();
      this.#db.exec(nested ? "RELEASE document_engine" : "COMMIT");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) {
        this.#db.exec(nested ? "ROLLBACK TO document_engine; RELEASE document_engine" : "ROLLBACK");
      }
      throw error;
    }
  }
}
