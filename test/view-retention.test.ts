import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pruneViewDetails } from "@/lib/view-retention";
import { pruneShareViews, pruneSiteViews } from "@/lib/db-shares";

vi.mock("@/lib/db-shares", () => ({ pruneShareViews: vi.fn(), pruneSiteViews: vi.fn() }));

const shares = vi.mocked(pruneShareViews);
const sites = vi.mocked(pruneSiteViews);

beforeEach(() => { vi.stubEnv("RESLOPE_VIEW_RETENTION_DAYS", "7"); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it("alternates tables until only the share backlog has full batches", async () => {
  const order: string[] = [];
  const batches = [1000, 1000, 4];
  shares.mockImplementation(async () => {
    order.push("share");
    return batches.shift()!;
  });
  sites.mockImplementation(async () => {
    order.push("site");
    return 2;
  });

  expect(await pruneViewDetails(1_700_000_000_000)).toBe(2006);
  expect(order).toEqual(["share", "site", "share", "share"]);
  const cutoff = 1_700_000_000_000 - 7 * 86_400_000;
  expect(shares.mock.calls).toEqual([[cutoff], [cutoff], [cutoff]]);
  expect(sites.mock.calls).toEqual([[cutoff]]);
});

it("stops before starting the site batch when the first batch spent the budget", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  shares.mockImplementation(async () => {
    clock.mockReturnValue(20_001);
    return 1000;
  });
  sites.mockResolvedValue(1000);

  expect(await pruneViewDetails()).toBe(1000);
  expect(shares).toHaveBeenCalledTimes(1);
  expect(sites).not.toHaveBeenCalled();
});
