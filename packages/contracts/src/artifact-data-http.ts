import { z } from "zod";
import { DATA_BATCH_MAX_WRITES, MAX_DATA_PATH_BYTES } from "./artifact-data";
import { connectorNameSchema, type DataRule } from "./capabilities";
import type { JsonObject } from "./artifact-data";
import type { RuntimeProfile } from "./artifact-data-runtime";

export const dataRequestLevel = z.enum(["view", "interact", "admin", "owner"]);
const as_level = dataRequestLevel.optional();
const path = z.string().min(1).max(MAX_DATA_PATH_BYTES);
export const dataPageFields = { path, limit: z.number().int().min(1).max(1000).optional(), cursor: z.string().optional(), as_level };
export const dataQueryFields = {
  where: z.array(z.strictObject({
    field: z.string(),
    op: z.enum(["==", "!=", "<", "<=", ">", ">=", "in", "not-in", "array-contains"]),
    value: z.unknown(),
  })).max(10).optional(),
  order_by: z.strictObject({ field: z.string(), direction: z.enum(["asc", "desc"]).optional() }).optional(),
};
export const dataProfileIds = z.array(z.string().max(256)).max(100);
export const dataRuntimeRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("permissions") }),
  z.strictObject({ action: z.literal("connector_status") }),
  z.strictObject({ action: z.literal("connector_run"), name: connectorNameSchema }),
  z.strictObject({ action: z.literal("roles") }),
  z.strictObject({ action: z.literal("metadata") }),
  z.strictObject({ action: z.literal("me") }),
  z.strictObject({ action: z.literal("can"), operation: z.enum(["read", "write"]), path }),
  z.strictObject({ action: z.literal("profiles"), ids: dataProfileIds }),
  z.strictObject({ action: z.literal("search"), query: z.string().max(200) }),
]);

export const runtimePublishRequest = z.union([
  z.string(),
  z.array(z.strictObject({
    path: z.string().min(1).max(1024),
    content: z.string(),
    ifMatch: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  })).min(1),
]);

export const dataReadRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("get"), path, as_level }),
  z.strictObject({ action: z.literal("list"), ...dataPageFields }),
  z.strictObject({ action: z.literal("query"), ...dataPageFields, ...dataQueryFields }),
  z.strictObject({ action: z.literal("profiles"), ids: dataProfileIds.optional(), as_level }),
]);

export const dataMutationFields = { path, if_version: z.number().int().positive().optional() };
const mutations = {
  set: { action: z.literal("set"), ...dataMutationFields, data: z.unknown() },
  update: { action: z.literal("update"), ...dataMutationFields, data: z.unknown() },
  str_replace: {
    action: z.literal("str_replace"), ...dataMutationFields,
    data: z.strictObject({ field: z.string(), old: z.string().min(1), new: z.string() }),
  },
  delete: { action: z.literal("delete"), ...dataMutationFields },
};

const dataMutation = z.discriminatedUnion("action", [
  z.strictObject(mutations.set), z.strictObject(mutations.update),
  z.strictObject(mutations.str_replace), z.strictObject(mutations.delete),
]);
export const dataBatchWrites = z.array(dataMutation).min(1).max(DATA_BATCH_MAX_WRITES);

export const dataPageWriteHeader = "x-artifact-data-page-write";
const pageMutations = [z.strictObject(mutations.set), z.strictObject(mutations.update), z.strictObject(mutations.delete)] as const;
export const dataPageWriteRequest = z.discriminatedUnion("action", [
  ...pageMutations,
  z.strictObject({ action: z.literal("batch"), writes: z.array(z.discriminatedUnion("action", pageMutations)).min(1).max(DATA_BATCH_MAX_WRITES) }),
  z.strictObject({ action: z.literal("acquire"), path, data: z.unknown().optional(), ttl_ms: z.number().optional() }),
]);

export const dataWriteRequest = z.discriminatedUnion("action", [
  z.strictObject({ ...mutations.set, as_level }),
  z.strictObject({ ...mutations.update, as_level }),
  z.strictObject({ ...mutations.str_replace, as_level }),
  z.strictObject({ ...mutations.delete, as_level }),
  z.strictObject({ action: z.literal("acquire"), ...dataMutationFields, data: z.unknown().optional(), ttl_ms: z.number().optional(), as_level }),
  z.strictObject({ action: z.literal("batch"), writes: dataBatchWrites, as_level }),
]);

export const dataRestoreRequest = z.strictObject({
  generation: z.number().int().positive(),
  if_generation: z.number().int().positive(),
});

export type ArtifactDataDocument = {
  path: string;
  data: JsonObject;
  version: number;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
};

export type ArtifactDataDescription = {
  collections: { path: string; count: number }[];
  limits: { max_bytes: number; max_documents: number };
  generation: number;
  rules: { served: DataRule[]; current: DataRule[] };
  total_bytes?: number;
};

export type ArtifactDataGet = { document: ArtifactDataDocument | null };
export type ArtifactDataPage = { documents: ArtifactDataDocument[]; cursor: string | null };
export type ArtifactDataProfiles = { profiles: (RuntimeProfile | null)[] | null };
export type ArtifactDataCollection = { collection: string; generation: number; documents: ArtifactDataDocument[] };
export type ArtifactDataWrite = { generation: number; writes: { path: string; version?: number }[]; acquired?: boolean };

export type ForkDataMode = "empty" | "copy";
export type ForkDataOptions =
  | { state: "disabled" | "empty" }
  | { state: "ready"; documents: number; collections: number };
export type ArtifactDataSnapshots = { generation: number; snapshots: { generation: number; updated_at: number }[] };
export type ArtifactDataRestore = { generation: number; restored_from: number; updated_at: number };

export const personalDataRequest = z.union([
  z.strictObject({ action: z.enum(["review", "export"]) }),
  z.strictObject({ action: z.enum(["share", "withdraw", "delete"]), path, review: z.string().length(64) }),
  z.strictObject({ action: z.literal("delete_all"), review: z.string().length(64) }),
]);

type PersonalSummary = { path: string; data: JsonObject };
export type PersonalRecord = {
  path: string;
  review: string;
  preview: PersonalSummary | null;
  shared: PersonalSummary | null;
};
export type PersonalReview = { records: PersonalRecord[]; review: string; writable: boolean };
