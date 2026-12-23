import type { PackageJobStatus } from "@reslope/contracts/package-job";
import { acknowledgeJobs, jobNotice, readJobReceipts, unreadJob } from "@reslope/ui/account/job-notices";
import { describe, expect, it } from "vitest";

function task(name: string, status: PackageJobStatus["status"]): PackageJobStatus {
  return {
    versionId: "ver_" + name, title: name + ".zip", status, stage: status, attempts: 1, retryable: false,
    processedFiles: 0, totalFiles: null, targetSlug: null, expiresAt: 1_900_000_000_000,
  };
}

const saved = task("recipes", "completed");
const stopped = task("menus", "failed");
const retryable = { ...stopped, retryable: true };
const waiting = task("photos", "queued");
const working = task("prices", "processing");

describe("Which upload needs attention", () => {
  it.each([
    { visible: [saved, waiting, stopped], seen: [], notice: "failed" },
    { visible: [saved, working, stopped], seen: [], notice: "failed" },
    { visible: [saved, waiting, retryable], seen: [], notice: "failed" },
    { visible: [saved, working, retryable], seen: [], notice: "failed" },
    { visible: [stopped, waiting, saved], seen: [stopped], notice: "running" },
    { visible: [saved, waiting, stopped], seen: [stopped], notice: "running" },
    { visible: [saved, stopped], seen: [stopped], notice: "completed" },
    { visible: [saved, stopped], seen: [saved, stopped], notice: null },
    { visible: [], seen: [], notice: null },
  ])("shows $notice for result set %#", ({ visible, seen, notice }) => {
    expect(jobNotice(visible, acknowledgeJobs(seen, {}))).toBe(notice);
  });

  it.each([waiting, working])("keeps a $status task visible without writing a receipt", job => {
    const seen = acknowledgeJobs([job], {});
    expect(seen).toEqual({});
    expect(unreadJob(job, seen)).toBe(false);
    expect(jobNotice([job], seen)).toBe("running");
  });

  it.each([waiting, working])("acknowledges finished results alongside a $status job", job => {
    const visible = [saved, job, stopped];
    const earlier = acknowledgeJobs([stopped], {});
    const seen = acknowledgeJobs(visible, earlier);
    expect(seen).toEqual({ ver_menus: "failed:1", ver_recipes: "completed:1" });
    expect(jobNotice(visible, seen)).toBe("running");
    expect(jobNotice([saved, stopped], seen)).toBeNull();
  });

  it("leaves offscreen results alone when a reader visits the task list", () => {
    const earlier = { ver_specials: "completed:2" };
    const seen = acknowledgeJobs([stopped], earlier);
    expect(seen).toEqual({ ...earlier, ver_menus: "failed:1" });
    expect(unreadJob(stopped, seen)).toBe(false);
    expect(unreadJob(task("orders", "failed"), seen)).toBe(true);
    expect(earlier).toEqual({ ver_specials: "completed:2" });
  });
});

describe("Reading a result again", () => {
  const previous = { ...stopped, attempts: 3, generation: "breakfast" };
  const seen = readJobReceipts(JSON.stringify(acknowledgeJobs([previous], {})));

  it("recognizes a failure receipt written before jobs had generations", () => {
    const stored = JSON.stringify(acknowledgeJobs([stopped], {}));
    expect(jobNotice([stopped], readJobReceipts(stored))).toBeNull();
  });

  it("remembers an acknowledged failure after reload", () => {
    expect(unreadJob({ ...previous }, seen)).toBe(false);
    expect(jobNotice([previous], seen)).toBeNull();
  });

  it("distinguishes a manual retry that fails at the same attempt number", () => {
    const next = { ...previous, generation: "lunch" };
    expect(jobNotice([{ ...next, status: "queued", attempts: 0 }], seen)).toBe("running");
    expect(unreadJob(next, seen)).toBe(true);
    expect(jobNotice([next], seen)).toBe("failed");
    const updated = acknowledgeJobs([next], seen);
    expect(unreadJob(next, updated)).toBe(false);
    expect(unreadJob({ ...next, status: "completed" }, updated)).toBe(true);
  });

  it.each([null, "incomplete {", "null", "[]", "42", '{"ver_none":true}', '{"ver_menu":false,"other":"failed:1"}', '{"elsewhere":"completed:2"}'])(
    "ignores invalid receipt data %s", raw => {
      expect(readJobReceipts(raw)).toEqual({});
    },
  );

  it("keeps the latest hundred receipts when writing or reading a long history", () => {
    const jobs = Array.from({ length: 150 }, (_, n) => task("menu" + n, "completed"));
    const expected = jobs.slice(-100).map(job => job.versionId);
    const history = Object.fromEntries(jobs.map(job => [job.versionId, "completed:1"]));
    expect(Object.keys(acknowledgeJobs(jobs, {}))).toEqual(expected);
    expect(Object.keys(readJobReceipts(JSON.stringify(history)))).toEqual(expected);
  });
});
