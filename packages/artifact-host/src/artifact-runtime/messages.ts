import { parseCollectionPath, parseDocumentPath, validateDocumentBody, validateQuery, DATA_BATCH_MAX_BYTES } from "@reslope/contracts/artifact-data";
import { dataPageWriteRequest, type ArtifactDataDocument, type ArtifactDataGet, type ArtifactDataPage } from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol, type DataRead, type RuntimeCapability, type RuntimeDocument, type RuntimeEnvelope, type RuntimeReadResult, type RuntimeReply, type RuntimeRpcError } from "@reslope/contracts/artifact-data-runtime";

const { protocol, schemaVersion, capabilities } = dataRuntimeProtocol;
const maxTimerDelay = 2 ** 31 - 1;

export type Fields = Record<string, unknown>;
/** What the site's data routes answered. No reply at all is null. */
export type SiteReply = { status: number; data?: unknown; dbDisabled: boolean; retryDelay: number; writeBinding: string | null };
export type ReadRequest = { action: DataRead["action"]; path: string; body: string };

const failure = (code: string, message: string, rpc = -32000) => ({ code: rpc, message, data: { code } }) satisfies RuntimeRpcError;
export const errors = {
  unavailable: failure("unavailable", "Artifact data is unavailable."),
  invalid: failure("invalid_argument", "Invalid data request.", -32602),
  limit: failure("resource_exhausted", "Artifact data request limit reached."),
  notGranted: failure("not_granted", "Data write is not allowed."),
  quota: failure("quota_exceeded", "Artifact data quota exceeded."),
  conflict: failure("conflict", "Data write conflicts with the stored document."),
  notWriter: failure("not_writer", "Content editing is unavailable in this view."),
};
export const downloadErrors = {
  bad_request: failure("bad_request", "Invalid download request.", -32602),
  declined: failure("declined", "The viewer declined the download."),
  rate_limited: failure("rate_limited", "A download request is already pending."),
  rejected_extension: failure("rejected_extension", "File extension is not allowed."),
  request_unknown: failure("request_unknown", "Unknown export request.", -32601),
  unavailable: failure("unavailable", "Downloads are unavailable."),
};

export const record = (value: unknown): value is Fields => value !== null && typeof value === "object" && !Array.isArray(value);
export const onlyFields = (value: Fields, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
export const requestId = (value: unknown): value is number => Number.isSafeInteger(value) && value as number > 0;

export function openEnvelope(message: unknown): { rpc: Fields; channelId: string } | undefined {
  if (!record(message) || !onlyFields(message, ["protocol", "schemaVersion", "channelId", "rpc"])) return;
  const { rpc, channelId } = message;
  if (message.protocol !== protocol || message.schemaVersion !== schemaVersion) return;
  if (typeof channelId !== "string" || !/^[a-f0-9]{32}$/.test(channelId)) return;
  if (record(rpc) && onlyFields(rpc, ["jsonrpc", "id", "method", "params"]) && rpc.jsonrpc === "2.0") return { rpc, channelId };
}

export function sealEnvelope(channelId: string, rpc: RuntimeReply): RuntimeEnvelope<RuntimeReply> {
  return { protocol, schemaVersion, channelId, rpc: { jsonrpc: "2.0", ...rpc } };
}

/** The capability a page asks for, when it knows the binding of this very reader. */
export function capabilityRequest({ method, id, params }: Fields, binding: string): { id: number; name: RuntimeCapability } | undefined {
  if (method !== "runtime.use" || !requestId(id) || !record(params)) return;
  if (!onlyFields(params, ["name", "readerBinding"]) || params.readerBinding !== binding) return;
  const name = capabilities.find(capability => capability === params.name);
  return name && { id, name };
}

/** The read a page may send on, with nothing in it that names a site, a version or an access level. */
export function readRequest({ action, path, ...options }: Fields): ReadRequest | undefined {
  let read: DataRead;
  try {
    if (action === "query") {
      if (!onlyFields(options, ["where", "order_by", "limit"])) return;
      const { where, order, limit } = validateQuery(options, action);
      read = { action, path: parseCollectionPath(path).path, where, ...(order && { order_by: order }), limit };
    } else {
      if ((action !== "get" && action !== "list") || Object.keys(options).length) return;
      read = { action, path: (action === "get" ? parseDocumentPath : parseCollectionPath)(path).path };
    }
  } catch { return; }
  const body = JSON.stringify(read);
  if (new TextEncoder().encode(body).length <= DATA_BATCH_MAX_BYTES) return { action: read.action, path: read.path, body };
}

export type WriteTarget = { path: string; collection: string };
const validKey = new RegExp("^" + dataRuntimeProtocol.operationKeyPattern + "$");

export function writeRequest({ operationKey, ...params }: Fields) {
  const input = dataPageWriteRequest.safeParse(params);
  if (!input.success) return { error: errors.invalid };
  const write = input.data;
  if (operationKey !== undefined && (write.action === "acquire" || typeof operationKey !== "string" || !validKey.test(operationKey))) {
    return { error: errors.invalid };
  }
  try {
    const targets = (write.action === "batch" ? write.writes : [write]).map(item => {
      const { collection, path } = parseDocumentPath(item.path);
      if ("data" in item && !(item.action === "acquire" && item.data === undefined)) validateDocumentBody(item.data);
      return { path, collection };
    });
    const body = JSON.stringify(write);
    if (new TextEncoder().encode(body).length > DATA_BATCH_MAX_BYTES) return { error: errors.quota };
    return { action: write.action, targets, body, operationKey: operationKey === undefined ? undefined : "page:" + operationKey };
  } catch (error) {
    return { error: error instanceof RangeError ? errors.quota : errors.invalid };
  }
}

function pageDocument({ path, data, version, created_at, updated_at }: ArtifactDataDocument): RuntimeDocument {
  return { path, data, version, created_at, updated_at };
}

/** The part of a read's answer a page may see, or undefined when the answer has another shape. */
export function readResult(action: DataRead["action"], data: unknown): RuntimeReadResult | undefined {
  try {
    if (action !== "get") return { documents: (data as ArtifactDataPage).documents.map(pageDocument) };
    const found = (data as ArtifactDataGet).document;
    return found && pageDocument(found);
  } catch { /* An unexpected answer is an unavailable read. */ }
}

/** What a confirmed write reports to the page, or undefined when the answer does not confirm this write. */
export function writeResult(action: string, targets: WriteTarget[], reply: SiteReply | null): true | { acquired: boolean } | undefined {
  const data = reply?.data;
  if (reply?.status !== 200 || !record(data) || !requestId(data.generation) || !Array.isArray(data.writes)) return;
  const { acquired, writes } = data;
  if (action === "acquire" ? typeof acquired !== "boolean" : acquired !== undefined) return;
  if (acquired === false) return writes.length === 0 ? { acquired } : undefined;
  if (writes.length !== targets.length || !targets.every(({ path }, i) => record(writes[i]) && writes[i].path === path)) return;
  return acquired === true ? { acquired } : true;
}

export function writeError(reply: SiteReply | null): RuntimeRpcError {
  switch (reply?.status) {
    case 400: return errors.invalid;
    case 403: {
      const { data } = reply;
      const refresh = record(data) && data.code === "not_granted" && data.refresh_binding === true;
      return refresh ? { ...errors.notGranted, data: { ...errors.notGranted.data, refreshBinding: true } } : errors.notGranted;
    }
    case 401: case 404: case 410: return errors.notGranted;
    case 409: return errors.conflict;
    case 413: return errors.quota;
    case 429: return errors.limit;
    default: return errors.unavailable;
  }
}

export const accessLost = (reply: SiteReply) => [401, 403, 404, 410].includes(reply.status);

/** Half to all of a wait that doubles with each failure, up to the polling interval. */
export function backoff(base: number, failures: number) {
  return Math.min(dataRuntimeProtocol.pollMs, base * 2 ** failures) * (0.5 + Math.random() * 0.5);
}

/** The wait a Retry-After header asks for, as long as a timer can hold. */
export function retryDelay(header: string | null | undefined, now: number) {
  const value = header?.trim();
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(delay) ? Math.min(Math.max(0, delay), maxTimerDelay) : 0;
}
