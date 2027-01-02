import { z } from "zod";

export const DATA_BATCH_MAX_WRITES = 50;
export const DATA_BATCH_MAX_BYTES = 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 256 * 1024;

export type DataReadLevel = "view" | "interact" | "admin";
export type DataReadOptions = { versionId?: string; asLevel?: DataReadLevel };
export type DataObject = Record<string, unknown>;
/** How long a reservation lasts. The server silently uses the nearest of the two for anything beyond them, see DocumentEngine in src/lib/data/engine.ts. */
export const RESERVATION = { min: 1_000, max: 600_000, usual: 30_000 };

const target = { path: z.string().min(1).max(1000), if_version: z.number().int().positive().optional() };
/** The writes of a batch, as dataBatchWrites in packages/contracts/src/artifact-data-http.ts has them. test/cli-data-contract.test.ts compares the two. */
export const dataBatchWrites = z.array(z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("set"), ...target, data: z.unknown() }),
  z.strictObject({ action: z.literal("update"), ...target, data: z.unknown() }),
  z.strictObject({ action: z.literal("str_replace"), ...target, data: z.strictObject({ field: z.string(), old: z.string().min(1), new: z.string() }) }),
  z.strictObject({ action: z.literal("delete"), ...target }),
])).min(1).max(DATA_BATCH_MAX_WRITES);
export type DataMutation = z.infer<typeof dataBatchWrites>[number];

export type DataDocument = {
  path: string;
  data: DataObject;
  version: number;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
};

export type DataDescription = {
  collections: { path: string; count: number }[];
  limits: { max_bytes: number; max_documents: number };
  generation: number;
  rules: { served: DataObject[]; current: DataObject[] };
  total_bytes?: number;
};

type DataReadPath = { path: string; as_level?: DataReadLevel };
type DataPagination = DataReadPath & { limit?: number; cursor?: string };
export type DataFilter = {
  field: string;
  op: "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "not-in" | "array-contains";
  value: unknown;
};
export type DataReadRequest =
  | ({ action: "get" } & DataReadPath)
  | ({ action: "list" } & DataPagination)
  | { action: "profiles"; ids: string[] }
  | ({ action: "query"; where?: DataFilter[]; order_by?: { field: string; direction?: "asc" | "desc" } } & DataPagination);

export type DataGet = { document: DataDocument | null };
/** Null for somebody the server does not name, and null altogether when it names nobody. */
export type DataProfiles = { profiles: ({ id: string; name?: string; avatarUrl?: string; email?: string } | null)[] | null };
export type DataPage = { documents: DataDocument[]; cursor: string | null };
export type DataCollection = { collection: string; generation: number; documents: DataDocument[] };

export type DataSet = { action: "set"; path: string; data: DataObject; if_version?: number };
export type DataAcquire = { action: "acquire"; path: string; data?: DataObject; if_version?: number; ttl_ms: number };
export type DataWriteRequest = DataMutation | DataAcquire | { action: "batch"; writes: DataMutation[] };
export type DataWriteResult = { generation: number; writes: { path: string; version?: number }[]; acquired?: boolean };

export type DataExportOptions = DataReadOptions & ({ format: "sqlite" } | { format: "json"; collection: string });
export type DataSnapshots = { generation: number; snapshots: { generation: number; updated_at: number }[] };
export type DataRestore = { generation: number; restored_from: number; updated_at: number };

/** What `data runtime` asks. A connector runs at its own address. */
export type RuntimeQuestion =
  | { action: "permissions" | "roles" | "metadata" | "me" | "connector_status" }
  | { action: "can"; operation: "read" | "write"; path: string }
  | { action: "profiles"; ids: string[] }
  | { action: "search"; query: string };

type PersonalSummary = { path: string; data: DataObject };
export type PersonalRecord = { path: string; review: string; preview: PersonalSummary | null; shared: PersonalSummary | null };
export type PersonalReview = { records: PersonalRecord[]; review: string; writable: boolean };
export type PersonalChange = { action: "share" | "withdraw" | "delete"; path: string; review: string } | { action: "delete_all"; review: string };
