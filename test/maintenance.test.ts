import { afterEach, expect, it, vi } from "vitest";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { __resetMaintenanceForTests, maintenanceTick } from "@/lib/maintenance";
import { purgeDeletedSites } from "@/lib/admin";
import { pruneAuditLogsJob } from "@/lib/audit-retention";
import { backfillThumbnails } from "@/lib/thumbnails";
import { maintainContentIndex } from "@/lib/retrieval/content-index";

const cleanup = vi.hoisted(() => vi.fn<() => Promise<{ errors: number }>>());
vi.mock("@/lib/comments/attachments", () => ({ sweepCommentAttachments: cleanup }));
vi.mock("@/lib/admin", () => ({ expireAnonymousSitesJob: vi.fn(), purgeDeletedSites: vi.fn() }));
vi.mock("@/lib/audit-retention", () => ({ pruneAuditLogsJob: vi.fn() }));
vi.mock("@/lib/thumbnails", () => ({ backfillThumbnails: vi.fn() }));
vi.mock("@/lib/retrieval/content-index", () => ({ maintainContentIndex: vi.fn() }));
vi.mock("@/lib/upload-session", () => ({ sweepExpiredSessions: vi.fn() }));
vi.mock("@/lib/db-accounts", () => ({ pruneOauth: vi.fn() }));
vi.mock("@/lib/db", () => ({ rbacTransaction: async (run: () => unknown) => run() }));
vi.mock("@/lib/notifications/service", () => ({ pruneNotifications: vi.fn() }));
vi.mock("@/lib/view-retention", () => ({ pruneViewDetails: vi.fn() }));

const hour = 3_600_000;

function holdCleanup() {
  let finish!: (errors: number) => void;
  const job = new Promise<{ errors: number }>(resolve => { finish = errors => resolve({ errors }); });
  cleanup.mockReturnValueOnce(job);
  return finish;
}

afterEach(async () => {
  await flushAfterResponseForTests();
  __resetMaintenanceForTests();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("reports partial image failures and retries at the next hour", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const finish = holdCleanup();
  cleanup.mockResolvedValue({ errors: 0 });
  const now = 10 * hour;
  try {
    expect(maintenanceTick(now)).toBeUndefined();
    expect(backfillThumbnails).toHaveBeenCalledTimes(1);
    expect(maintainContentIndex).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    maintenanceTick(now + 1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  } finally {
    finish(2);
  }

  await flushAfterResponseForTests();
  expect(log).toHaveBeenCalledWith(expect.stringContaining("image cleanup"), { errors: 2 });
  maintenanceTick(now + hour);
  expect(cleanup).toHaveBeenCalledTimes(2);
});

it("still runs audit and purge jobs when image cleanup rejects", async () => {
  const failure = new Error("storage unavailable");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  cleanup.mockRejectedValueOnce(failure).mockResolvedValue({ errors: 0 });
  maintenanceTick(hour);
  await flushAfterResponseForTests();

  expect(log).toHaveBeenCalledWith("[maintenance]", failure);
  expect(pruneAuditLogsJob).toHaveBeenCalledTimes(1);
  expect(purgeDeletedSites).toHaveBeenCalledTimes(1);
  maintenanceTick(2 * hour);
  expect(cleanup).toHaveBeenCalledTimes(2);
});

it("holds teardown until the deferred image job finishes", async () => {
  const finish = holdCleanup();
  maintenanceTick(hour);
  const drained = vi.fn();
  const teardown = flushAfterResponseForTests().then(drained);
  await Promise.resolve();
  finish(0);
  expect(drained).not.toHaveBeenCalled();
  await teardown;
  expect(drained).toHaveBeenCalledTimes(1);
});
