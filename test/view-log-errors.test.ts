import { afterEach, expect, it, vi } from "vitest";
import { recordSiteOpen } from "@/lib/db-shares";
import { logShareView, logSiteOpen } from "@/lib/share";
import type { Share, Site } from "@/lib/types";

vi.mock("@/lib/db-shares", async original => ({ ...await original<object>(), recordSiteOpen: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(recordSiteOpen).mockReset();
});

const site = { id: "site" } as Site;
const link = { id: "share", siteId: site.id } as Share;

it.each([
  ["direct", (request: Request) => logSiteOpen(request, site, null, null)],
  ["share", (request: Request) => logShareView(request, link, null, null)],
] as const)("keeps the %s opening readable and reports only safe database details", async (entry, open) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failure = new Error("password authentication failed for user secret-user");
  vi.mocked(recordSiteOpen).mockRejectedValue(Object.assign(failure, {
    code: "28P01", detail: "secret token", query: "secret query", parameters: ["secret"],
  }));

  const request = new Request("https://example.test", { headers: { "user-agent": "Mozilla/5.0" } });
  await expect(open(request)).resolves.toBeUndefined();
  expect(log.mock.calls).toEqual([[
    `[views] Failed to record ${entry} opening`, { siteId: "site", errorName: "Error", code: "28P01" },
  ]]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
});

it("recognizes a pool timeout without a SQLSTATE", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(recordSiteOpen).mockRejectedValue(new Error("timeout exceeded when trying to connect"));
  await logSiteOpen(new Request("https://example.test"), site, null, null);
  expect(log.mock.calls[0][1]).toMatchObject({ reason: "connection_timeout" });
});
