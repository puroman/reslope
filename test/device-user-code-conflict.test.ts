import { afterEach, expect, it, vi } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { insertDeviceGrant } from "@/lib/db-accounts";
import { UserCodeConflictError } from "@/lib/metadata-model";

afterEach(async () => {
  vi.restoreAllMocks();
  vi.doUnmock("@/lib/db-accounts");
  vi.resetModules();
  await closeDbForTests();
});

it("distinguishes an occupied user code from a duplicate device ID", async () => {
  const createdAt = Date.now();
  const reserve = (deviceCode: string) => insertDeviceGrant({
    userCode: "ABCD-EFGH", deviceCode, createdAt, expiresAt: createdAt + 60_000,
  });
  await reserve("dc-one");
  await expect(reserve("dc-two")).rejects.toBeInstanceOf(UserCodeConflictError);
});

async function attempt(failure: "collision" | "offline" | "exhausted") {
  const save = vi.fn<typeof insertDeviceGrant>();
  vi.doMock("@/lib/db-accounts", async original => ({
    ...await original<typeof import("@/lib/db-accounts")>(), insertDeviceGrant: save,
  }));
  const { deviceStart } = await import("@/lib/application/identity/linked-accounts");
  const { UserCodeConflictError: Collision } = await import("@/lib/metadata-model");
  vi.spyOn(console, "error").mockImplementation(() => {});
  if (failure === "offline") save.mockRejectedValue(new Error("connect ECONNREFUSED"));
  if (failure === "collision") save.mockRejectedValueOnce(new Collision()).mockResolvedValue(undefined);
  if (failure === "exhausted") save.mockRejectedValue(new Collision());
  const response = await deviceStart(new Request("http://x/api/v1/device/start", { method: "POST" }));
  return { response, codes: save.mock.calls.map(([grant]) => grant.userCode) };
}

it("returns the replacement code after a collision", async () => {
  const { response, codes } = await attempt("collision");
  expect(response.status).toBe(200);
  expect(codes).toHaveLength(2);
  expect(codes[1]).not.toBe(codes[0]);
  expect((await response.json()).user_code).toBe(codes[1]);
});

it.each([["offline", 1], ["exhausted", 3]] as const)("stops issuing codes when %s", async (failure, count) => {
  const { response, codes } = await attempt(failure);
  expect(response.status).toBe(500);
  expect(codes).toHaveLength(count);
});
