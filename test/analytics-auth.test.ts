import { afterEach, expect, it, vi } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { handleOidcCallback } from "@/lib/oidc-callback";
import { resolveSession } from "@/lib/session";
import { previousNames } from "@/lib/sign-in/cookies";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();

vi.mock("@/lib/oidc", () => ({
  completeLogin: async () => ({ returnTo: "/me", subject: "analytics-account" }),
  clearFlowCookie: () => "oidc_flow=; Path=/; Max-Age=0",
}));

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

it.each(["new-user", "same-millisecond"])("counts one registration for repeated visits by %s", async providerSubject => {
  if (providerSubject === "same-millisecond") vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const profile = { authProvider: "test", providerSubject };
  const visits = [await upsertUser(profile), await upsertUser(profile)];
  expect(visits.map(visit => visit.created)).toEqual([true, false]);
  expect(visits[1].id).toBe(visits[0].id);
});

function cookieFields(response: Response, name: string) {
  const matches = response.headers.getSetCookie().filter(line => line.startsWith(name + "="));
  expect(matches, name).toHaveLength(1);
  return matches[0].split("; ");
}

async function finish(request: Request) {
  const start = Date.now();
  const response = await handleOidcCallback(request);
  const [change, path, expires, ...flags] = cookieFields(response, "__Host-reslope_auth_change");
  expect(change).toMatch(/^__Host-reslope_auth_change=[a-f0-9-]{36}$/);
  expect(path).toBe("Path=/");
  expect(expires).toMatch(/^Expires=.+$/);
  const expiry = Date.parse(expires.slice("Expires=".length));
  // HTTP dates omit the fractional second.
  expect(expiry).toBeGreaterThan(start + 119_000);
  expect(expiry).toBeLessThanOrEqual(Date.now() + 120_000);
  expect(flags).toEqual(["Max-Age=120", "Secure", "SameSite=lax"]);
  return { response, change };
}

it("each sign-in tells other tabs to refresh even when analytics is off", async () => {
  vi.stubEnv("RESLOPE_POSTHOG_KEY", undefined);
  vi.stubEnv("RESLOPE_BASE_PATH", "/artifacts");
  const callback = new Request("https://app.example.com/artifacts/api/auth/callback?code=secret&state=secret");
  const initial = await finish(callback);
  const returning = await finish(callback);
  expect(returning.change).not.toBe(initial.change);

  for (const { response } of [initial, returning]) {
    const [cookie, ...attributes] = cookieFields(response, "__Host-reslope_session");
    expect(cookie).toMatch(/^__Host-reslope_session=[^;]+$/);
    expect(attributes).toEqual(expect.arrayContaining(["Path=/", "Secure", "HttpOnly"]));
    expect(cookieFields(response, previousNames(true).session)).toContain("Max-Age=0");
    const visit = new Request(new URL("/artifacts/api/v1/auth/me", callback.url), { headers: { cookie } });
    expect(await resolveSession(visit)).not.toBeNull();
  }
});
