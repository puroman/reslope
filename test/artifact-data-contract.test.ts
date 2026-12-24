import { expect, it } from "vitest";
import api from "../packages/contracts/routes/artifact-data.json";
import { DATA_BATCH_MAX_WRITES, DATA_RECEIPT_WINDOW_MS } from "@reslope/contracts/artifact-data";
import { dataReadRequest, dataWriteRequest } from "@reslope/contracts/artifact-data-http";

const data = "/api/v1/artifacts/{slug}/data";

it("documents the data routes and validates OpenAPI examples with the shared request contracts", () => {
  const read = api.paths[`${data}/read`].post;
  const write = api.paths[`${data}/write`].post;
  const describe = api.paths[data].get;
  const exported = api.paths[`${data}/export`].get;
  for (const operation of [read, write, describe, exported]) {
    expect(operation.responses["404"]).toBeDefined();
    expect(operation.responses["503"]).toBeDefined();
    expect(operation.parameters.map(p => p.name)).toEqual(expect.arrayContaining(["version_id", "X-Artifact-Share"]));
  }
  for (const { value } of Object.values(read.requestBody.content["application/json"].examples)) {
    expect(dataReadRequest.parse(value)).toEqual(value);
  }
  for (const { value } of Object.values(write.requestBody.content["application/json"].examples)) {
    expect(dataWriteRequest.parse(value)).toEqual(value);
  }
  expect(write.parameters.find(p => p.name === "Idempotency-Key")?.description)
    .toContain(`${DATA_RECEIPT_WINDOW_MS / 3_600_000} hours`);
  expect(exported.responses["200"].content["application/vnd.sqlite3"]).toBeDefined();
});

it("accepts standalone acquire with only caller-controlled write fields", () => {
  const set = { action: "set", path: "docs/one", data: {} };
  const acquire = { action: "acquire", path: "docs/one" };
  expect(dataWriteRequest.safeParse({ action: "batch", writes: Array(DATA_BATCH_MAX_WRITES).fill(set) }).success).toBe(true);
  expect(dataWriteRequest.safeParse({ action: "batch", writes: Array(DATA_BATCH_MAX_WRITES + 1).fill(set) }).success).toBe(false);
  expect(dataWriteRequest.safeParse({ action: "batch", writes: [{ ...set, as_level: "view" }] }).success).toBe(false);
  expect(dataWriteRequest.safeParse(acquire).success).toBe(true);
  expect(dataWriteRequest.safeParse({ action: "batch", writes: [acquire] }).success).toBe(false);
  expect(dataWriteRequest.safeParse({ ...acquire, ttl_ms: "1000" }).success).toBe(false);
  expect(dataWriteRequest.safeParse({ ...acquire, ttl_ms: Infinity }).success).toBe(false);
  expect(dataWriteRequest.safeParse({ ...acquire, holder: "u_other" }).success).toBe(false);
  expect(dataReadRequest.safeParse({ action: "get", path: "docs/one", limit: 1 }).success).toBe(false);
});
