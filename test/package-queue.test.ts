import { beforeEach, expect, it } from "vitest";
import { rbacQuery as q, rbacTransaction } from "@/lib/db";
import { createId } from "@/lib/metadata-model";
import * as jobs from "@/lib/packages/jobs";
import { createUploadSession } from "@/lib/upload-session";

const owner = "a:queue";
const now = 1_000_000, minute = 60_000;
beforeEach(async () => { await q("DELETE FROM package_jobs"); });

async function queued(payload: object = { generation: "first" }) {
  const { versionId } = await createUploadSession({ ownerKey: owner });
  await jobs.queueJob(q, { versionId, owner, payload: JSON.stringify(payload), expiresAt: now + 60 * minute, title: null, targetSlug: null }, now);
  return versionId;
}
const read = async (versionId: string, at = now) => (await jobs.readJob(q, versionId, owner, at))!;
const take = async (versionId: string, lease: string, at = now) => (await jobs.takeJob(q, versionId, lease, at))!;

it("queues an upload once, and only while it exists", async () => {
  const versionId = await queued();
  await jobs.queueJob(q, { versionId, owner, payload: '{"generation":"second"}', expiresAt: now + minute, title: "Other", targetSlug: null }, now);
  expect(await read(versionId)).toMatchObject({ generation: "first", title: "Files", status: "queued", attempts: 0 });
  const missing = createId("ver");
  await jobs.queueJob(q, { versionId: missing, owner, payload: "{}", expiresAt: now + minute, title: null, targetSlug: null }, now);
  expect(await jobs.readJob(q, missing, owner, now)).toBeNull();
  expect(await jobs.readJob(q, versionId, "a:someone-else", now)).toBeNull();
});

it("gives a job to one worker, and to another when the first stops renewing it", async () => {
  const versionId = await queued();
  const taken = await Promise.all(["a", "b", "c"].map(lease => jobs.takeJob(q, versionId, lease, now)));
  const [first] = taken.filter(job => job !== null);
  expect(taken.filter(Boolean)).toHaveLength(1);
  expect(await jobs.renewJob(q, first, now + 30_000)).toBe(true);
  expect(await jobs.nextJob(q, now + minute)).toBeNull();
  expect(await jobs.nextJob(q, now + 2 * minute)).toBe(versionId);
  const second = await take(versionId, "successor", now + 2 * minute);
  expect(second.attempt).toBe(2);

  const late = now + 2 * minute + 1;
  expect(await jobs.renewJob(q, first, late)).toBe(false);
  expect(await jobs.reportProgress(q, first, { stage: "publishing", processed: 9 }, late)).toBe(false);
  await expect(jobs.finishJob(q, first, {}, late)).rejects.toMatchObject({ statusCode: 409 });
  await expect(jobs.saveResult(q, first, {}, late)).rejects.toMatchObject({ statusCode: 409 });
  await jobs.failJob(q, first, new Error("late"), late);
  expect(await read(versionId, late)).toMatchObject({ status: "processing", stage: "queued", processedFiles: 0 });
});

it("does not finish a job after its time ran out, even when nobody took it over", async () => {
  const job = await take(await queued(), "slow");
  await expect(jobs.finishJob(q, job, {}, now + minute)).rejects.toMatchObject({ statusCode: 409 });
});

it("never counts backwards within a stage", async () => {
  const versionId = await queued(), job = await take(versionId, "a");
  for (const processed of [2, 3, 1]) await jobs.reportProgress(q, job, { stage: "extracting", processed, total: 3 }, now);
  expect(await read(versionId)).toMatchObject({ processedFiles: 3, totalFiles: 3 });
  await jobs.reportProgress(q, job, { stage: "publishing", processed: 0 }, now);
  expect(await read(versionId)).toMatchObject({ stage: "publishing", processedFiles: 0, totalFiles: null });
});

it.each([
  ["our own failure", new Error("disk /private/path is full"), "queued", true, { status: 500, body: { error: "Package processing could not finish. Retry shortly." } }],
  ["a conflict", Object.assign(new Error("Busy"), { statusCode: 409 }), "queued", true, { status: 409, body: { error: "Busy" } }],
  ["a newer version", Object.assign(new Error("Newer"), { statusCode: 409, code: "version_conflict", data: { error: "Newer", code: "version_conflict" } }), "failed", false, { status: 409, body: { error: "Newer", code: "version_conflict" } }],
  ["a refused package", Object.assign(new Error("Bad file"), { statusCode: 400 }), "failed", false, { status: 400, body: { error: "Bad file" } }],
])("handles %s", async (_, error, status, retryable, failure) => {
  const versionId = await queued();
  await jobs.failJob(q, await take(versionId, "a"), error, now);
  expect(await read(versionId)).toMatchObject({ status, retryable, failure, error: failure.body.error });
  expect(await jobs.nextJob(q, now + 4999)).toBeNull();
  expect(await jobs.nextJob(q, now + 5000)).toBe(status === "queued" ? versionId : null);
});

it("gives up after three tries, and starts over by hand as a new generation", async () => {
  const versionId = await queued();
  for (let attempt = 1; attempt <= 3; attempt++) await jobs.failJob(q, await take(versionId, `try-${attempt}`), new Error("down"), now);
  expect(await read(versionId)).toMatchObject({ status: "failed", attempts: 3, retryable: true, generation: "first" });
  await jobs.requeueJob(q, versionId, owner, now, "second");
  await jobs.requeueJob(q, versionId, owner, now, "third");
  expect(await read(versionId)).toMatchObject({ status: "queued", attempts: 0, generation: "second" });
});

it("reads jobs that an earlier release stored", async () => {
  const versionId = await queued({});
  await q("UPDATE package_jobs SET state='failed',error='plain text',retryable=0 WHERE version_id=$1", [versionId]);
  const job = await read(versionId);
  expect(job).toMatchObject({ status: "failed", error: "plain text", retryable: false });
  expect(job).not.toHaveProperty("generation");
  expect(job).not.toHaveProperty("failure");
  await expect(jobs.requeueJob(q, versionId, owner, now, "next")).rejects.toMatchObject({ statusCode: 400 });
});

it("repairs the result of a finished job, but never brings a repaired error back", async () => {
  const versionId = await queued(), job = await take(versionId, "a");
  await jobs.finishJob(q, job, { url: "/s/a", tagsError: "down", previewError: "down" }, now);
  const stale = await read(versionId);
  await jobs.repairResult(rbacTransaction, stale, owner, { url: "https://a.example/s/a", dataNextSteps: [] });
  expect((await read(versionId)).result).toEqual({ url: "/s/a" });
  await jobs.repairResult(rbacTransaction, stale, owner, { url: "/s/a", tagsError: "down" });
  expect((await read(versionId)).result).toEqual({ url: "/s/a" });
});
