export const DATA_BATCH_MAX_WRITES = 50;
export const DATA_BATCH_MAX_BYTES = 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 256 * 1024;

export type DataReadLevel = "view" | "interact" | "admin";
export type DataReadOptions = { versionId?: string; asLevel?: DataReadLevel };
export type DataObject = Record<string, unknown>;

type DataDocument = {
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
  | ({ action: "query"; where?: DataFilter[]; order_by?: { field: string; direction?: "asc" | "desc" } } & DataPagination);

export type DataGet = { document: DataDocument | null };
export type DataPage = { documents: DataDocument[]; cursor: string | null };
export type DataCollection = { collection: string; generation: number; documents: DataDocument[] };

export type DataSet = { action: "set"; path: string; data: DataObject; if_version?: number };
export type DataWriteRequest = DataSet | { action: "batch"; writes: DataSet[] };
export type DataWriteResult = { generation: number; writes: { path: string; version?: number }[] };

export type DataExportOptions = DataReadOptions & ({ format: "sqlite" } | { format: "json"; collection: string });
export type DataSnapshots = { generation: number; snapshots: { generation: number; updated_at: number }[] };
export type DataRestore = { generation: number; restored_from: number; updated_at: number };
