import { DATA_BATCH_MAX_BYTES, DATA_BATCH_MAX_WRITES, type DocumentQuery, type JsonObject, type JsonValue } from "./artifact-data";
import type { CommentComposerTarget } from "./discussions/contracts";

export const dataRuntimeProtocol = {
  protocol: "artifact-runtime",
  schemaVersion: 1,
  capabilities: ["db", "user", "permissions", "comments", "downloads", "alerts", "artifact", "self", "connectors"],
  timeoutMs: 10_000,
  readerReadyTimeoutMs: 30_000,
  writeTimeoutMs: 35_000,
  connectorTimeoutMs: 300_000,
  maxSubscriptions: 64,
  maxBatchWrites: DATA_BATCH_MAX_WRITES,
  maxBatchBytes: DATA_BATCH_MAX_BYTES,
  operationKeyPattern: "[a-zA-Z0-9_.:-]{1,128}",
  pollMs: 30_000,
  readerBindingParam: "__artifact_data_reader",
  readerReady: "artifact-data-reader-ready",
  dbDisabledHeader: "x-artifact-runtime-db-disabled",
} as const;

export const downloadLimits = {
  maxBytes: 10 * 1024 * 1024,
  extensions: [
    "csv", "docx", "epub", "gif", "html", "jpeg", "jpg", "json", "md", "mp4", "pdf",
    "png", "pptx", "svg", "ttf", "txt", "webm", "webp", "xlsx", "zip",
  ],
} as const;

export const ALERT_KINDS = ["timer", "group", "reminder"] as const;
export type AppAlert = { id: string; kind: typeof ALERT_KINDS[number]; at: number };
export type AlertRequest = { action: "status" } | { action: "cancel"; id: string } | ({ action: "schedule" } & AppAlert);
export type AlertStatus = Record<AppAlert["kind"] | "background", boolean>;

export type RuntimeDownload = { filename: string; data: Blob };
type DownloadValidationError = "bad_request" | "rejected_extension" | "request_unknown";

export function validateDownload(
  input: unknown,
  limits: { maxBytes: number; extensions: readonly string[] },
  safeRelativePath: (path: string, packagePaths: boolean) => string | null,
): RuntimeDownload | DownloadValidationError {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return "bad_request";
  if (Object.hasOwn(input, "exportToken") || Object.hasOwn(input, "requestId")) return "request_unknown";
  if (Object.keys(input).some(key => key !== "filename" && key !== "data")) return "bad_request";
  const { filename, data } = input as Record<string, unknown>;
  if (typeof filename !== "string" || filename.length > 255 || /[\uD800-\uDFFF]/u.test(filename)) return "bad_request";
  const name = filename.normalize("NFC");
  if (name !== name.trim() || name.startsWith(".") || /[<>:"/\\|?*\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\s*\.|$)/i.test(name) ||
      safeRelativePath(name, true) !== name) return "bad_request";
  const dot = name.lastIndexOf(".");
  if (dot < 1 || !limits.extensions.includes(name.slice(dot + 1).toLowerCase())) return "rejected_extension";

  if (data instanceof Blob) return data.size <= limits.maxBytes ? { filename: name, data } : "bad_request";
  try {
    let bytes: string | Uint8Array<ArrayBuffer>;
    if (typeof data === "string" && data.length <= limits.maxBytes) {
      bytes = data;
    } else if (data instanceof ArrayBuffer && data.byteLength <= limits.maxBytes) {
      bytes = new Uint8Array(data);
    } else if (ArrayBuffer.isView(data) && data.buffer instanceof ArrayBuffer && data.byteLength <= limits.maxBytes) {
      bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else return "bad_request";
    const blob = new Blob([bytes]);
    return blob.size <= limits.maxBytes ? { filename: name, data: blob } : "bad_request";
  } catch {
    return "bad_request";
  }
}

export type DataRead = { action: "get" | "list"; path: string } |
  ({ action: "query"; path: string } & Omit<DocumentQuery, "cursor">);

export type DataMutation = { path: string; if_version?: number } & (
  { action: "set" | "update"; data: JsonObject } | { action: "delete" }
);
export type DataWrite = DataMutation | { action: "acquire"; path: string; data?: JsonObject; ttl_ms?: number };
export type PageWrite = (DataMutation & { operationKey?: string }) |
  { action: "batch"; writes: DataMutation[]; operationKey?: string } |
  Extract<DataWrite, { action: "acquire" }>;

export type RuntimeDocument = {
  path: string;
  data: JsonObject;
  version: number;
  created_at: number;
  updated_at: number;
};

export type RuntimeReadResult = RuntimeDocument | null | { documents: RuntimeDocument[] };
export type RuntimeCapability = typeof dataRuntimeProtocol.capabilities[number];
export type RuntimePermissionMap = Partial<Record<RuntimeCapability, "granted">>;
export type RuntimeProfile = { id: string; name?: string; avatarUrl?: string; email?: string };
export type RuntimeRoles = { isOwner: boolean; canEdit: boolean };
export type RuntimeAction =
  | { action: "permissions" | "roles" | "me" | "metadata" | "connector_status" }
  | { action: "connector_run"; name: string }
  | { action: "can"; operation: "read" | "write"; path: string }
  | { action: "profiles"; ids: string[] }
  | { action: "search"; query: string };
export type RuntimePublishFile = { path: string; content: string; ifMatch?: string };
export type RuntimePublishInput = string | RuntimePublishFile[];
export type RuntimeConnectorStatus = {
  name: string;
  state: "needs_key" | "live" | "needs_approval" | "stopped";
  lastRunAt: number | null;
  lastResult: string | null;
  nextRunAt: number | null;
  lastTrigger: "schedule" | "owner" | "editor" | "agent" | "page" | null;
};
export type RuntimeResult = AlertStatus | { connectors: RuntimeConnectorStatus[] } | { code: "ok"; fetchedAt: string } | { title: string } | { versionId: string } | RuntimePermissionMap | RuntimeRoles | RuntimeProfile | (RuntimeProfile | null)[] | boolean | null;
export type RuntimeRpcError = { code: number; message: string; data?: { code: string; refreshBinding?: true } };

export type LocalRequest = { key: string } & (
  { action: "saveDraft"; data: JsonObject } |
  { action: "getDraft" | "clearDraft" | "getPending" | "status" | "retry" | "resolve" }
);

export type RuntimeRequest =
  | { id: number; method: "db.local"; params: LocalRequest }
  | { id: number; method: "runtime.use"; params: { name: RuntimeCapability; readerBinding: string } }
  | { id: number; method: "runtime.call"; params: RuntimeAction }
  | { id: number; method: "comments.openComposer"; params: { target?: CommentComposerTarget } }
  | { id: number; method: "artifact.publish"; params: RuntimePublishInput }
  | { id: number; method: "alerts.call"; params: AlertRequest }
  | { id: number; method: "downloads.save"; params: RuntimeDownload }
  | { id: number; method: "db.get" | "db.subscribe"; params: DataRead }
  | { id: number; method: "db.requestShare"; params: { path: string } }
  | { id: number; method: "db.write"; params: PageWrite }
  | { method: "db.unsubscribe"; params: { subscriptionId: number } }
  | { method: "runtime.close" };

type Result<T> = { result: T; error?: never } | { error: RuntimeRpcError; result?: never };
export type RuntimeReply =
  | ({ id: number } & Result<{ local: JsonValue } | RuntimeResult | { write: true; offline?: true } | { acquired: boolean } | { status: "saved" } | RuntimeReadResult>)
  | { method: "db.snapshot"; params: { subscriptionId: number } & Result<RuntimeReadResult> }
  | { method: "runtime.retire"; params: { publicationIds: number[] } }
  | { method: "runtime.invalidate" | "db.invalidate" };

export type RuntimeEnvelope<Message = RuntimeRequest | RuntimeReply> = {
  protocol: typeof dataRuntimeProtocol.protocol;
  schemaVersion: typeof dataRuntimeProtocol.schemaVersion;
  channelId: string;
  rpc: { jsonrpc: "2.0" } & Message;
};
