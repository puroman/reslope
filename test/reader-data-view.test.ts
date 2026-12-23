import { expect, it } from "vitest";
import { bytesLabel, earlierSnapshots, matching, outcome, restoreProblem, visibleDocuments } from "../apps/web/src/data-view";

it("ends the view on a refusal and lets everything else be tried again", () => {
  for (const status of [400, 401, 403, 404, 410]) expect(outcome(status), String(status)).toBe("refused");
  for (const status of [undefined, 0, 302, 409, 429, 500, 503]) expect(outcome(status), String(status)).toBe("failed");
  expect([outcome(200), outcome(204)]).toEqual(["answered", "answered"]);
});

it("says why a restore did not happen", () => {
  expect([200, 400, 409, 413, 403, 503, undefined].map(restoreProblem)).toEqual([undefined, "rules", "conflict", "quota", "refused", "failed", "failed"]);
});

it("offers only snapshots older than the live data", () => {
  const snapshots = [3, 2, 1].map(generation => ({ generation, updated_at: generation }));
  expect(earlierSnapshots({ generation: 2, snapshots } as never).map(item => item.generation)).toEqual([1]);
  expect(earlierSnapshots(undefined)).toEqual([]);
});

it("filters by document name, not by collection", () => {
  const documents = ["shifts/Morning", "shifts/late"].map(path => ({ path })) as never;
  expect(matching(documents, " morn ").map(item => item.path)).toEqual(["shifts/Morning"]);
  expect(matching(documents, "shifts")).toEqual([]);
  expect(matching(documents, "")).toHaveLength(2);
});

it("counts and measures for people", () => {
  expect(visibleDocuments({ collections: [{ count: 2 }, { count: 3 }] } as never)).toBe(5);
  expect([0, 1023, 1536, 5 * 1024 ** 2].map(bytes => bytesLabel(bytes, "en"))).toEqual(["0 B", "1,023 B", "1.5 KiB", "5 MiB"]);
});
