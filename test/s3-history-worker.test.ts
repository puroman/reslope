import { afterEach, expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { startHistoryWorker } from "@/lib/s3-history-worker";

const { indexLegacyVersion } = vi.hoisted(() => ({ indexLegacyVersion: vi.fn() }));
vi.mock("@/lib/db", () => ({ rbacQuery: vi.fn() }));
vi.mock("@/lib/versioned-s3", () => ({
  VersionedS3Storage: class {
    indexLegacyVersion = indexLegacyVersion;
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("picks up the next version promptly, then returns to idle polling", async () => {
  vi.useFakeTimers();
  let claims = 0;
  vi.mocked(rbacQuery).mockImplementation(async (sql) => {
    if (sql.includes("INSERT INTO s3_indexed_versions") && ++claims <= 2)
      return [{ site_id: "site", version_id: String(claims) }];
    return [];
  });
  const worker = startHistoryWorker();
  try {
    await vi.advanceTimersByTimeAsync(10_000);
    expect(indexLegacyVersion).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(indexLegacyVersion).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(claims).toBe(3);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(claims).toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(claims).toBe(4);
  } finally {
    await worker.stop();
  }
  await vi.advanceTimersByTimeAsync(10_000);
  expect(claims).toBe(4);
});

it("waits for active work at shutdown without scheduling another pass", async () => {
  vi.useFakeTimers();
  vi.mocked(rbacQuery).mockImplementation(async (sql) =>
    sql.includes("INSERT INTO s3_indexed_versions") ? [{ site_id: "site", version_id: "v1" }] : [],
  );
  let finishIndex!: () => void;
  indexLegacyVersion.mockReturnValueOnce(new Promise<void>((resolve) => { finishIndex = resolve; }));
  const worker = startHistoryWorker();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(indexLegacyVersion).toHaveBeenCalledTimes(1);
  const stopping = worker.stop();
  finishIndex();
  await stopping;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(indexLegacyVersion).toHaveBeenCalledTimes(1);
});
