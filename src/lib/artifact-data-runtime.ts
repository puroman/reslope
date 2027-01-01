import { createDataValidators, dataValidationLimits, type DataQueryOperator, type DocumentQuery, type JsonObject, type JsonValue } from "@reslope/contracts/artifact-data";
import { createDataQueryTools } from "@reslope/contracts/artifact-data-query";
import { dataRuntimeProtocol, downloadLimits, validateDownload, type AppAlert, type DataRead, type DataWrite, type DataMutation, type PageWrite, type RuntimeAction, type LocalRequest, type RuntimeEnvelope, type RuntimeProfile, type RuntimePublishInput, type RuntimeRequest } from "@reslope/contracts/artifact-data-runtime";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";

import type { CommentComposerTarget } from "@reslope/contracts/discussions/contracts";

type DocumentSnapshot = Readonly<{
  id: string;
  exists: boolean;
  version?: number;
  data(): JsonObject | undefined;
  metadata: Readonly<{ hasPendingWrites: boolean; version?: number; createdAt?: number; updatedAt?: number }>;
}>;
type DocumentChange = Readonly<{
  type: "added" | "modified" | "removed";
  doc: DocumentSnapshot;
  oldIndex: number;
  newIndex: number;
}>;
type QuerySnapshot = Readonly<{
  docs: readonly DocumentSnapshot[];
  size: number;
  empty: boolean;
  metadata: Readonly<{ hasPendingWrites: boolean }>;
  docChanges(): readonly DocumentChange[];
}>;
type DataError = Error & { code: string };
type Result = Record<string, unknown>;
type RuntimeWindow = Window & { reslope?: { use?: (name: string) => Promise<unknown> }; claude?: { use?: (name: string) => Promise<unknown> } };

function installDataRuntime(
  parentOrigin: string,
  readerBinding: string,
  dbServed: boolean,
  protocol: typeof dataRuntimeProtocol,
  validators: ReturnType<typeof createDataValidators>,
  queryTools: ReturnType<typeof createDataQueryTools>,
  checkDownload: (input: unknown) => ReturnType<typeof validateDownload>,
  makeCommentTarget?: (input: unknown) => CommentComposerTarget | null,
) {
  const frame = window as RuntimeWindow;
  const host = window.parent;
  const randomId = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  const channelId = randomId();
  const { maxSubscriptions, timeoutMs, readerReadyTimeoutMs, writeTimeoutMs, connectorTimeoutMs } = protocol;
  const { parseDocumentPath, parseCollectionPath, validateQuery, validateDocumentBody } = validators;
  const defaultLimit = validateQuery({}, "list").limit;
  const pending = new Map<number, { finish: (reply: Result) => void; data: boolean; publication: boolean }>();
  const subscriptions = new Map<number, {
    receive: (reply: Result) => void;
    fail: (error: DataError) => void;
    projectWrite: (affected: Set<string>) => void;
  }>();
  const writes = new Map<number, DataWrite[]>();
  function* pendingWrites() {
    for (const group of writes.values()) yield* group;
  }
  let writeQueue = Promise.resolve();
  let writeEpoch = 0;
  let writable = false;
  let offline = false;
  let needsWriteDiscovery = false;
  let lastId = 0;
  let closed = false;
  let discovery: Promise<typeof db | null> | undefined;
  let readerReady = false;
  const introductions = new Map<number, () => void>();
  let replyPort: MessagePort | undefined;

  function error(code: string, message = code): DataError {
    return Object.assign(new Error(message), { code });
  }

  function record(value: unknown): value is Result {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function hasReply(value: Result): boolean {
    if (Object.hasOwn(value, "result")) return !Object.hasOwn(value, "error");
    const failure = value.error;
    return Object.hasOwn(value, "error") && record(failure) && Number.isInteger(failure.code) && typeof failure.message === "string";
  }

  function envelope(rpc: RuntimeRequest): RuntimeEnvelope<RuntimeRequest> {
    return {
      protocol: protocol.protocol,
      schemaVersion: protocol.schemaVersion,
      channelId,
      rpc: { jsonrpc: "2.0", ...rpc },
    };
  }

  function post(rpc: RuntimeRequest) {
    const message = envelope(rpc);
    if (rpc.method === "db.requestShare" || rpc.method === "db.local" || rpc.method === "db.write" || rpc.method === "runtime.call" || rpc.method === "comments.openComposer" || rpc.method === "alerts.call" || rpc.method === "downloads.save" || rpc.method === "artifact.publish") {
      if (!replyPort) throw error("not_granted");
      replyPort.postMessage(message);
    } else host.postMessage(message, parentOrigin);
  }

  function postDiscovery(rpc: RuntimeRequest) {
    const message = envelope(rpc);
    if (replyPort) {
      replyPort.postMessage(message);
      return;
    }
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event => { if (event.isTrusted) acceptReply(event.data); };
    try {
      host.postMessage(message, parentOrigin, [port2]);
      replyPort = port1;
    } catch (error) {
      port1.close();
      port2.close();
      throw error;
    }
  }

  function request(rpc: Extract<RuntimeRequest, { id: number }>): Promise<unknown> {
    if (closed) return Promise.reject(error("unavailable"));
    return new Promise((resolve, reject) => {
      const unavailable = { error: { message: "unavailable" } };
      const discovering = rpc.method === "runtime.use";
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (reply: Result) => {
        clearTimeout(timer);
        pending.delete(rpc.id);
        introductions.delete(rpc.id);
        if (Object.hasOwn(reply, "result")) resolve(reply.result);
        else {
          const failure = reply.error;
          if (rpc.method === "db.write" && record(failure) && record(failure.data) && failure.data.refreshBinding === true) {
            writeEpoch++;
            writable = false;
            needsWriteDiscovery = true;
            discovery = undefined;
          }
          reject(fromRpcError(failure));
        }
      };
      const send = () => {
        clearTimeout(timer);
        introductions.delete(rpc.id);
        if (rpc.method !== "downloads.save" && rpc.method !== "db.requestShare") {
          const deadline = rpc.method === "runtime.call" && rpc.params.action === "connector_run" ? connectorTimeoutMs
            : rpc.method === "db.local" || rpc.method === "db.write" || rpc.method === "artifact.publish" ? writeTimeoutMs : timeoutMs;
          timer = setTimeout(() => finish(unavailable), deadline);
        }
        try {
          if (discovering) postDiscovery(rpc);
          else post(rpc);
        } catch {
          finish(unavailable);
        }
      };
      pending.set(rpc.id, {
        finish, data: rpc.method.startsWith("db.") || (rpc.method === "runtime.use" && rpc.params.name === "db"),
        publication: rpc.method === "artifact.publish",
      });
      if (discovering && !readerReady) {
        timer = setTimeout(() => finish(unavailable), readerReadyTimeoutMs);
        introductions.set(rpc.id, send);
      } else send();
    });
  }

  function fromRpcError(value: unknown): DataError {
    if (!record(value)) return error("unavailable");
    const code = record(value.data) && typeof value.data.code === "string" ? value.data.code : "unavailable";
    return error(code, typeof value.message === "string" ? value.message : code);
  }

  function retire(publicationIds: number[] = []) {
    closed = true;
    window.removeEventListener("message", onMessage);
    for (const [id, { publication, finish }] of pending) {
      if (!publication || !publicationIds.includes(id)) finish({ error: { message: "unavailable" } });
    }
    for (const subscription of subscriptions.values()) subscription.fail(error("unavailable"));
  }

  function close() {
    if (replyPort) {
      post({ method: "runtime.close" });
      replyPort.close();
      replyPort = undefined;
    }
    retire();
  }

  function onMessage(event: MessageEvent<unknown>) {
    if (!event.isTrusted || event.source !== host || event.origin !== parentOrigin || event.data !== protocol.readerReady) return;
    readerReady = true;
    for (const send of introductions.values()) send();
  }

  function acceptReply(message: unknown) {
    if (!record(message) || message.protocol !== protocol.protocol || message.schemaVersion !== protocol.schemaVersion ||
        message.channelId !== channelId || !record(message.rpc) || message.rpc.jsonrpc !== "2.0") return;
    const rpc = message.rpc;
    if (Object.hasOwn(rpc, "id")) {
      if (typeof rpc.id === "number" && !Object.hasOwn(rpc, "method") && hasReply(rpc)) pending.get(rpc.id)?.finish(rpc);
    } else if (rpc.method === "db.snapshot" && record(rpc.params) && typeof rpc.params.subscriptionId === "number" && hasReply(rpc.params)) {
      subscriptions.get(rpc.params.subscriptionId)?.receive(rpc.params);
    } else if (rpc.method === "db.invalidate") {
      writeEpoch++;
      writable = false;
      discovery = undefined;
      for (const { data, finish } of pending.values()) if (data) finish({ error: { message: "unavailable" } });
      for (const subscription of subscriptions.values()) subscription.fail(error("unavailable"));
    } else if (rpc.method === "runtime.retire" && record(rpc.params) && Array.isArray(rpc.params.publicationIds)) {
      retire(rpc.params.publicationIds);
    } else if (rpc.method === "runtime.invalidate") {
      close();
    }
  }

  function freezeJson<T extends JsonValue | undefined>(value: T): T {
    if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
      for (const child of Object.values(value)) freezeJson(child);
      Object.freeze(value);
    }
    return value;
  }

  function makeDocument(id: string, data: JsonObject | undefined, metadata: DocumentSnapshot["metadata"]): DocumentSnapshot {
    return Object.freeze({ id, exists: data !== undefined, version: metadata.version, data: () => data, metadata: Object.freeze(metadata) });
  }

  function documentSnapshot(path: string, id: string, row: unknown, previous?: DocumentSnapshot): DocumentSnapshot {
    if (row === null) {
      return previous?.exists === false ? previous : makeDocument(id, undefined, { hasPendingWrites: false });
    }
    if (!record(row) || row.path !== path || typeof row.version !== "number" || !Number.isSafeInteger(row.version) || row.version < 1 ||
        typeof row.created_at !== "number" || !Number.isSafeInteger(row.created_at) ||
        typeof row.updated_at !== "number" || !Number.isSafeInteger(row.updated_at)) throw error("unavailable");

    const { version, created_at: createdAt, updated_at: updatedAt } = row;
    if (previous?.metadata.version === version && previous.metadata.createdAt === createdAt &&
        previous.metadata.updatedAt === updatedAt) return previous;
    const { json } = validateDocumentBody(row.data);
    const data = freezeJson(JSON.parse(json) as JsonObject);
    return makeDocument(id, data, { hasPendingWrites: false, version, createdAt, updatedAt });
  }

  function optimisticDocument(path: string, base: DocumentSnapshot, previous?: DocumentSnapshot): DocumentSnapshot {
    let data = base.data();
    let hasPendingWrites = false;
    for (const operation of pendingWrites()) {
      if (operation.path !== path) continue;
      hasPendingWrites = true;
      switch (operation.action) {
        case "set": data = operation.data; break;
        case "delete": data = undefined; break;
        case "update": if (data) data = queryTools.mergeDocument(data, operation.data); break;
        case "acquire": data = queryTools.mergeDocument(data ?? {}, operation.data ?? {}); break;
      }
    }
    if (!hasPendingWrites) return base;
    const { version, createdAt, updatedAt } = base.metadata;
    if (previous?.metadata.hasPendingWrites && previous.metadata.version === version &&
        previous.metadata.createdAt === createdAt && previous.metadata.updatedAt === updatedAt &&
        JSON.stringify(previous.data()) === JSON.stringify(data)) return previous;
    return makeDocument(base.id, freezeJson(data), { hasPendingWrites, version, createdAt, updatedAt });
  }

  function queryDocuments(read: DataRead, result: unknown, previous: readonly DocumentSnapshot[] = []) {
    const limit = read.action === "query" ? read.limit : undefined;
    if (!record(result) || !Array.isArray(result.documents) ||
        result.documents.length > (limit ?? defaultLimit)) throw error("unavailable");

    const oldById = new Map(previous.map(doc => [doc.id, doc]));
    const seen = new Set<string>();
    return Array.from(result.documents, (row: unknown) => {
      if (!record(row) || typeof row.path !== "string") throw error("unavailable");
      const { id, collection } = parseDocumentPath(row.path);
      if (collection !== read.path || seen.has(id)) throw error("unavailable");
      seen.add(id);
      return documentSnapshot(row.path, id, row, oldById.get(id));
    });
  }

  function querySnapshot(docs: readonly DocumentSnapshot[], before: readonly DocumentSnapshot[], hasPendingWrites: boolean): QuerySnapshot {
    const oldById = new Map(before.map((doc, index) => [doc.id, { doc, index }]));
    const seen = new Set<string>();
    const changes: DocumentChange[] = [];
    docs.forEach((doc, index) => {
      seen.add(doc.id);
      const prior = oldById.get(doc.id);
      if (doc !== prior?.doc) changes.push(Object.freeze({
        type: prior ? "modified" : "added", doc, oldIndex: prior?.index ?? -1, newIndex: index,
      }));
    });
    const removals: DocumentChange[] = [];
    before.forEach((doc, index) => {
      if (!seen.has(doc.id)) removals.push(Object.freeze({ type: "removed", doc, oldIndex: index, newIndex: -1 }));
    });
    const diff = Object.freeze([...removals, ...changes]);
    return Object.freeze({
      docs: Object.freeze(docs), size: docs.length, empty: docs.length === 0,
      metadata: Object.freeze({ hasPendingWrites }), docChanges: () => diff,
    });
  }

  function projectQuery(
    path: string, options: ReturnType<typeof queryTools.prepareQuery>, base: readonly DocumentSnapshot[], previous?: QuerySnapshot,
  ) {
    const before = previous?.docs ?? [];
    const ids = new Set<string>();
    for (const operation of pendingWrites()) {
      const key = parseDocumentPath(operation.path);
      if (key.collection === path) ids.add(key.id);
    }
    if (!ids.size) return querySnapshot(base, before, false);

    const docs = new Map(base.map(doc => [doc.id, doc]));
    const last = new Map(before.map(doc => [doc.id, doc]));
    let hasPendingWrites = false;
    for (const id of ids) {
      const original = docs.get(id);
      const projected = optimisticDocument(path + "/" + id, original ?? makeDocument(id, undefined, { hasPendingWrites: false }), last.get(id));
      const data = projected.data();
      const visible = data !== undefined && queryTools.matches(data, options.where);
      hasPendingWrites ||= Boolean(original || visible);
      if (visible) docs.set(id, projected);
      else docs.delete(id);
    }
    const sort = (doc: DocumentSnapshot) => ({
      id: doc.id, sort: options.order && queryTools.getSortValue(doc.data()!, options.order.field),
    });
    const ordered = [...docs.values()].map(doc => ({ doc, key: sort(doc) }))
      .sort((a, b) => queryTools.compareRows(a.key, b.key, options.order?.direction ?? "asc"))
      .slice(0, options.limit).map(({ doc }) => doc);
    return querySnapshot(ordered, before, hasPendingWrites);
  }

  function readers<B, T>(
    read: DataRead, snapshot: (result: unknown, previous?: B) => B, project: (base: B, previous?: T) => T,
  ) {
    function decode(result: unknown, previous?: B): B {
      try { return snapshot(result, previous); }
      catch { throw error("unavailable"); }
    }
    return {
      async get(): Promise<T> {
        const result = await request({ id: ++lastId, method: "db.get", params: read });
        if (closed) throw error("unavailable");
        return project(decode(result));
      },
      onSnapshot(next: (snapshot: T) => void, onError?: (error: DataError) => void): () => void {
        if (typeof next !== "function" || (onError !== undefined && typeof onError !== "function")) {
          throw new TypeError("Snapshot callbacks must be functions.");
        }
        if (closed) throw error("unavailable");
        if (subscriptions.size >= maxSubscriptions) throw error("resource_exhausted");

        const id = ++lastId;
        let base: B | undefined;
        let previous: T | undefined;
        const stop = () => {
          if (!subscriptions.delete(id)) return false;
          base = undefined;
          previous = undefined;
          pending.get(id)?.finish({ error: { message: "unavailable" } });
          if (!closed) post({ method: "db.unsubscribe", params: { subscriptionId: id } });
          return true;
        };
        const fail = (failure: DataError) => {
          if (stop() && onError) queueMicrotask(() => onError(failure));
        };
        const emit = () => {
          if (base === undefined) return;
          const current = previous = project(base, previous);
          queueMicrotask(() => { if (subscriptions.has(id)) next(current); });
        };
        const deliver = (result: unknown) => {
          if (!subscriptions.has(id)) return;
          try { base = decode(result, base); emit(); }
          catch { fail(error("unavailable")); }
        };
        subscriptions.set(id, {
          fail,
          projectWrite(affected) {
            if (affected.has(read.path)) emit();
          },
          receive(reply) {
            if (base === undefined) return;
            if (Object.hasOwn(reply, "result")) deliver(reply.result);
            else fail(fromRpcError(reply.error));
          },
        });
        void request({ id, method: "db.subscribe", params: read }).then(deliver, fail);
        return () => { stop(); };
      },
    };
  }

  function writeBody(input: unknown): JsonObject {
    try { return freezeJson(JSON.parse(validateDocumentBody(input).json) as JsonObject); }
    catch (failure) { throw error(failure instanceof RangeError ? "quota_exceeded" : "invalid_argument"); }
  }

  const keyPattern = new RegExp("^" + protocol.operationKeyPattern + "$");
  function versionGuard(version: unknown) {
    if (version === undefined) return {};
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) throw error("invalid_argument");
    return { if_version: version };
  }

  function writeOptions(options: unknown = {}, batch = false) {
    if (!record(options) || Object.keys(options).some(key => key !== "operationKey" && (batch || key !== "if_version"))) {
      throw error("invalid_argument");
    }
    const { operationKey } = options;
    if (operationKey !== undefined && (typeof operationKey !== "string" || !keyPattern.test(operationKey))) throw error("invalid_argument");
    return { ...(!batch && versionGuard(options.if_version)), ...(operationKey !== undefined && { operationKey }) };
  }

  function mutation(item: unknown): DataMutation {
    if (!record(item)) throw error("invalid_argument");
    const { action, path, if_version } = item;
    if (typeof path !== "string" || Object.keys(item).some(key =>
      !["action", "path", "if_version"].includes(key) && (action === "delete" || key !== "data"))) throw error("invalid_argument");
    const guard = versionGuard(if_version);
    if (action === "delete") return { action, path, ...guard };
    if (action !== "set" && action !== "update") throw error("invalid_argument");
    return { action, path, data: writeBody(item.data), ...guard };
  }

  async function batch(items: unknown, options?: unknown) {
    await write(() => {
      if (!Array.isArray(items) || !items.length || items.length > protocol.maxBatchWrites) throw error("invalid_argument");
      const operation = { action: "batch" as const, writes: Array.from(items, mutation) };
      if (new TextEncoder().encode(JSON.stringify(operation)).length > protocol.maxBatchBytes) throw error("quota_exceeded");
      return { ...operation, ...writeOptions(options, true) };
    });
  }

  async function write(makeOperation: () => PageWrite) {
    if (needsWriteDiscovery && !closed) await discoverCapability("db");
    if (closed) throw error("unavailable");
    if (!writable) throw error("not_granted");
    if (writes.size >= maxSubscriptions) throw error("resource_exhausted");
    const params = makeOperation();
    const operations = params.action === "batch" ? params.writes : [params];
    const affected = new Set<string>();
    try {
      for (const { path } of operations) affected.add(path).add(parseDocumentPath(path).collection);
    } catch { throw error("invalid_argument"); }
    const epoch = writeEpoch;
    const id = ++lastId;
    const emit = () => { for (const subscription of subscriptions.values()) subscription.projectWrite(affected); };
    writes.set(id, operations);
    emit();
    const commit = writeQueue.then(async () => {
      try {
        if (epoch !== writeEpoch) throw error("not_granted");
        const result = await request({ id, method: "db.write", params });
        if (closed) throw error("unavailable");
        return result;
      } finally {
        writes.delete(id);
        if (!closed) emit();
      }
    });
    writeQueue = commit.then(() => undefined, () => undefined);
    return commit;
  }

  function doc(input: string) {
    const { path, id } = parseDocumentPath(input);
    return Object.freeze({
      path, id,
      ...readers({ action: "get", path },
        (result, previous?: DocumentSnapshot) => documentSnapshot(path, id, result, previous),
        (base, previous?: DocumentSnapshot) => optimisticDocument(path, base, previous)),
      async set(data: unknown, options?: unknown) { await write(() => ({ action: "set", path, data: writeBody(data), ...writeOptions(options) })); },
      async update(data: unknown, options?: unknown) { await write(() => ({ action: "update", path, data: writeBody(data), ...writeOptions(options) })); },
      async delete(options?: unknown) { await write(() => ({ action: "delete", path, ...writeOptions(options) })); },
      async acquire(options?: { ttlMs?: number; data?: unknown }) {
        const result = await write(() => {
          const { ttlMs, data } = options ?? {};
          if (ttlMs !== undefined && !Number.isFinite(ttlMs)) throw error("invalid_argument");
          return { action: "acquire", path, ...(ttlMs !== undefined && { ttl_ms: ttlMs }), ...(data !== undefined && { data: writeBody(data) }) };
        });
        if (!record(result) || typeof result.acquired !== "boolean") throw error("unavailable");
        return Object.freeze({ acquired: result.acquired });
      },
    });
  }

  function query(path: string, options: Omit<DocumentQuery, "cursor">, action: "list" | "query" = "query") {
    const read: DataRead = { action, path, ...options };
    const prepared = queryTools.prepareQuery(options, action);
    function refine(next: Omit<DocumentQuery, "cursor">) {
      const { where, order, limit } = validateQuery(next, "query");
      return query(path, { where, ...(order && { order_by: order }), limit });
    }
    return Object.freeze({
      ...readers(read, (result, previous?: readonly DocumentSnapshot[]) => queryDocuments(read, result, previous),
        (base, previous?: QuerySnapshot) => projectQuery(path, prepared, base, previous)),
      where(field: string, op: DataQueryOperator, value: unknown) {
        return refine({ ...options, where: [...options.where ?? [], { field, op, value }] });
      },
      orderBy(field: string, direction: "asc" | "desc" = "asc") {
        if (options.order_by) throw new TypeError("A query can have only one orderBy.");
        return refine({ ...options, order_by: { field, direction } });
      },
      limit(limit: number) {
        if (limit === undefined) throw new TypeError("Query limit is required.");
        return refine({ ...options, limit });
      },
    });
  }

  function collection(input: string) {
    const { path } = parseCollectionPath(input);
    return Object.freeze({
      path, ...query(path, {}, "list"),
      async add(data: unknown) {
        const documentPath = path + "/" + randomId();
        await write(() => ({ action: "set", path: documentPath, data: writeBody(data) }));
        return doc(documentPath);
      },
    });
  }

  async function locally(params: LocalRequest) {
    if (!writable || closed) throw error("not_granted");
    const reply = await request({ id: ++lastId, method: "db.local", params });
    if (!record(reply) || !Object.hasOwn(reply, "local")) throw error("unavailable");
    return reply.local;
  }

  const local = Object.freeze({
    get offline() { return offline; },
    async saveDraft(key: string, data: unknown) { return locally({ action: "saveDraft", key, data: writeBody(data) }); },
    getDraft: (key: string) => locally({ action: "getDraft", key }),
    clearDraft: (key: string) => locally({ action: "clearDraft", key }),
    getPending: (key: string) => locally({ action: "getPending", key }),
    status: (key: string) => locally({ action: "status", key }),
    retry: (key: string) => locally({ action: "retry", key }),
    resolve: (key: string) => locally({ action: "resolve", key }),
  });

  async function requestShare(input: string) {
    const { path } = parseDocumentPath(input);
    return await request({ id: ++lastId, method: "db.requestShare", params: { path } }) === true;
  }

  const db = Object.freeze({ doc, collection, requestShare, batch, local });

  function call(input: RuntimeAction) {
    return request({ id: ++lastId, method: "runtime.call", params: input }).catch(() => null);
  }

  async function me() {
    return await call({ action: "me" }) as RuntimeProfile | null;
  }

  async function role(key: "isOwner" | "canEdit") {
    const result = await call({ action: "roles" });
    return record(result) && result[key] === true;
  }

  const user = Object.freeze({
    isOwner: () => role("isOwner"),
    canEdit: () => role("canEdit"),
    async can(operation: unknown, path: unknown) {
      if ((operation !== "read" && operation !== "write") || typeof path !== "string") return false;
      return (await call({ action: "can", operation, path })) === true;
    },
    me,
    async id() { return (await me())?.id ?? null; },
    async name() { return (await me())?.name ?? ""; },
    async avatarUrl() { return (await me())?.avatarUrl ?? ""; },
    async email() { return (await me())?.email ?? ""; },
    async profiles(ids: unknown) {
      try {
        if (!Array.isArray(ids) || ids.length > 100) return null;
        const keys = Array.from(ids, id => typeof id === "string" && id.length <= 256 ? id : "");
        return await call({ action: "profiles", ids: keys });
      } catch { return null; }
    },
    async search(query: unknown) {
      return typeof query === "string" && query.length <= 200 ? await call({ action: "search", query }) : null;
    },
  });

  async function permissionState(names?: string | string[]) {
    const value = await call({ action: "permissions" });
    const granted = (name: string) => record(value) && Object.hasOwn(value, name) && value[name] === "granted";
    if (typeof names === "string") return granted(names) ? "granted" : "unavailable";
    try {
      return Object.fromEntries(protocol.capabilities.filter(name => granted(name) && (names === undefined ||
        (Array.isArray(names) && Array.prototype.includes.call(names, name)))).map(name => [name, "granted"]));
    } catch { return {}; }
  }

  const permissions = Object.freeze({
    state: permissionState,
    request: permissionState,
    async manage() { throw error("unavailable"); },
  });

  const commentTargets = new WeakSet<CommentComposerTarget>();
  async function unavailableCommentWrite() { throw error("unavailable"); }
  const comments = Object.freeze({
    async anchorFor(input: unknown) {
      if (!makeCommentTarget || await permissionState("comments") !== "granted" || closed) return null;
      const target = makeCommentTarget(input);
      if (!target) return null;
      commentTargets.add(target);
      return freezeJson(target);
    },
    async openComposer(target?: CommentComposerTarget) {
      if (target !== undefined && !commentTargets.has(target)) throw error("invalid_argument");
      await request({ id: ++lastId, method: "comments.openComposer", params: target ? { target } : {} });
    },
    canSendToClaude: () => false,
    create: unavailableCommentWrite,
    createThread: unavailableCommentWrite,
    reply: unavailableCommentWrite,
    edit: unavailableCommentWrite,
    delete: unavailableCommentWrite,
    resolve: unavailableCommentWrite,
    reopen: unavailableCommentWrite,
    sendToClaude: unavailableCommentWrite,
  });

  /** A page that offers its own `outerHTML` gives it away without what was added for this reader, such as the address of the preview. See `authoredSource` for the same on the server. */
  async function authoredFile(file: Blob) {
    const text = await file.text();
    if (!text.includes("data-artifact-")) return file;
    const root = new DOMParser().parseFromString(text, "text/html").documentElement;
    const added = [...root.querySelectorAll("[data-artifact-bootstrap]")].flatMap(node =>
      node.previousSibling instanceof Element && node.previousSibling.localName === "base" ? [node.previousSibling, node] : [node]);
    const attributes = [root.hasAttribute("data-artifact-theme") ? "data-theme" : "", "data-artifact-theme", "data-artifact-comment-select"]
      .filter(name => root.hasAttribute(name));
    if (!added.length && !attributes.length) return file;
    for (const node of added) node.remove();
    for (const name of attributes) root.removeAttribute(name);
    return new Blob([/^\s*<!doctype[^>]*>\s*/i.exec(text)?.[0] ?? "", root.outerHTML]);
  }

  let saving = false;
  const alerts = Object.freeze({
    status: () => request({ id: ++lastId, method: "alerts.call", params: { action: "status" } }),
    schedule: (input: AppAlert) => request({ id: ++lastId, method: "alerts.call", params: { ...input, action: "schedule" } })
      .catch(() => false),
    cancel: (id: string) => request({ id: ++lastId, method: "alerts.call", params: { action: "cancel", id } })
      .catch(() => false),
  });

  const downloads = Object.freeze({
    async save(input: unknown) {
      if (closed) throw error("unavailable");
      if (saving) throw error("rate_limited");
      const params = checkDownload(input);
      if (typeof params === "string") throw error(params);
      saving = true;
      try {
        if (/\.html$/i.test(params.filename)) params.data = await authoredFile(params.data);
        if (closed) throw error("unavailable");
        return await request({ id: ++lastId, method: "downloads.save", params });
      } finally {
        saving = false;
      }
    },
  });

  async function unavailableEdit() { throw error("unavailable"); }

  const artifact = Object.freeze({
    async publish(input: RuntimePublishInput) {
      return request({ id: ++lastId, method: "artifact.publish", params: input });
    },
    async metadata() {
      return request({ id: ++lastId, method: "runtime.call", params: { action: "metadata" } });
    },
    edit: unavailableEdit,
    sync: unavailableEdit,
  });

  const connectors = Object.freeze({
    run(name: string) {
      if (typeof name !== "string" || !name.trim()) return Promise.reject(error("invalid_argument"));
      return request({ id: ++lastId, method: "runtime.call", params: { action: "connector_run", name } });
    },
    status() {
      return request({ id: ++lastId, method: "runtime.call", params: { action: "connector_status" } });
    },
  });

  async function discoverCapability(name: string) {
    if (closed || host === window) return null;
    const discoveryName = name === "self" ? "artifact" : name;
    const capability = discoveryName === "artifact" ? artifact : name === "user" ? user : name === "permissions" ? permissions :
      name === "alerts" ? alerts : name === "connectors" ? connectors : name === "downloads" ? downloads : name === "comments" && makeCommentTarget ? comments : null;
    if (capability && (discoveryName === "alerts" || discoveryName === "artifact" || discoveryName === "user" || discoveryName === "permissions" || discoveryName === "comments" || discoveryName === "downloads" || discoveryName === "connectors")) {
      const granted = await request({ id: ++lastId, method: "runtime.use", params: { name: discoveryName, readerBinding } }).catch(() => false);
      return !closed && granted === true ? capability : null;
    }
    if (name !== "db" || !dbServed) return null;
    discovery ??= request({ id: ++lastId, method: "runtime.use", params: { name: "db", readerBinding } })
      .then(granted => {
        writable = Boolean(replyPort && record(granted) && granted.write === true);
        offline = writable && record(granted) && granted.offline === true;
        if (granted === true || granted === false || writable) needsWriteDiscovery = false;
        if (granted === true || writable) return db;
        if (granted !== false) discovery = undefined;
        return null;
      }, () => {
        discovery = undefined;
        return null;
      });
    const database = await discovery;
    return closed ? null : database;
  }

  window.addEventListener("message", onMessage);
  window.addEventListener("pagehide", close, { once: true });
  (frame.reslope ??= {}).use = discoverCapability;
  (frame.claude ??= {}).use = discoverCapability;
}

export function dataRuntimeBootstrap(parentOrigin: string, readerBinding: string, dbServed: boolean, commentPreview?: string): string {
  const args = JSON.stringify([parentOrigin, readerBinding, dbServed, dataRuntimeProtocol]).replaceAll("<", "\\u003c");
  return `<script data-artifact-bootstrap>(() => {
    const validators = (${createDataValidators.toString()})(${JSON.stringify(dataValidationLimits)});
    const checkDownload = input => (${validateDownload.toString()})(input,${JSON.stringify(downloadLimits)},${canonicalPreviewPath.toString()});
    (${installDataRuntime.toString()})(...${args},validators,(${createDataQueryTools.toString()})(validators.validateQuery),checkDownload,${commentPreview ?? "undefined"});
  })();</script>`;
}
