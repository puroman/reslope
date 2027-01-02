import { previousNames } from "@/lib/sign-in/cookies";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { it, expect, vi, afterEach } from "vitest";
import { bindBackgroundSession } from "@/lib/background-session";
import { POST, GET, DELETE } from "@/lib/application/identity/tokens";
import { startBrowserLogin } from "@/lib/application/identity/browser";
import { closeDbForTests } from "@/lib/db";
import { insertPublishToken, listPublishTokens, revokeUserSessions, setUserDisabled, upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession, resolveSession } from "@/lib/session";
import { safeEqual, sha256hex } from "@/lib/crypto";
import { ensureAnonId } from "@/lib/anon";

vi.mock("node:crypto", async load => {
  const original = await load<typeof import("node:crypto")>();
  return { ...original, timingSafeEqual: vi.fn(original.timingSafeEqual) };
});

const origin = "https://app.example.test";
const browser = (cookie = "", authorization = "") => new Request(origin, { headers: { cookie, authorization } });

async function account() {
  const user = await upsertUser({ authProvider: "test", providerSubject: randomUUID() });
  const result = await mintSession(browser(), user.id);
  return { user, session: result.session, cookie: result.cookie.split(";")[0] };
}

afterEach(async () => {
  await closeDbForTests();
  __resetRateLimitForTests();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("compares secrets with the platform primitive even on a mismatch of equal byte lengths", () => {
  expect(safeEqual("é", "ab")).toBe(false);
  expect(timingSafeEqual).toHaveBeenCalledWith(Buffer.from("é"), Buffer.from("ab"));
  expect(safeEqual("é", "a")).toBe(false);
  expect(safeEqual("é", "é")).toBe(true);
});

it("refuses invalid credentials even with a valid browser cookie and rechecks queued work", async () => {
  const { cookie, session, user } = await account();
  for (const value of ["aho_invalid", "ahp_invalid"]) {
    expect(await resolveSession(browser(cookie, "Bearer " + value))).toBeNull();
  }
  const job = browser(cookie);
  bindBackgroundSession(job, null);
  expect(await resolveSession(job)).toBeNull();
  bindBackgroundSession(job, session);
  expect((await resolveSession(job))?.id).toBe(session.id);
  await revokeUserSessions(user.id);
  await expect(resolveSession(job)).rejects.toMatchObject({ statusCode: 401 });
});

it("creates no key when the account is disabled before the request body arrives", async () => {
  const { cookie, user } = await account();
  const send = (body: BodyInit) => POST(new Request(origin, {
    method: "POST", headers: { origin, cookie }, body, duplex: "half",
  } as RequestInit));
  const [empty, none] = [await send("{}"), await send("null")];
  expect([empty.status, none.status]).toEqual([400, 400]);
  expect(await none.json()).toEqual(await empty.json());

  const late = new ReadableStream({
    async pull(controller) {
      await setUserDisabled(user.id, Date.now(), "Left");
      controller.enqueue(new TextEncoder().encode('{"name":"Laptop"}'));
      controller.close();
    },
  }, { highWaterMark: 0 });
  expect((await send(late)).status).toBe(401);
  expect(await listPublishTokens(user.id)).toEqual([]);
});

it("keeps anonymous credentials on their own origin and out of operator requests", () => {
  const { cookie, anonId } = ensureAnonId(browser());
  expect(anonId).toMatch(/^anon_[\w-]{32}$/);
  expect(cookie).toBe(`__Host-reslope_anon=${anonId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=15552000; Secure`);
  expect(ensureAnonId(browser("reslope_anon=" + anonId)).anonId).not.toBe(anonId);
  expect(ensureAnonId(browser(previousNames(false).anonymous + "=" + anonId)).anonId).not.toBe(anonId);
  expect(ensureAnonId(browser(previousNames(true).anonymous + "=" + anonId))).toEqual({ anonId, cookie });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
  expect(ensureAnonId(browser(cookie!.split(";")[0], "Bearer operator"))).toEqual({ anonId: null, cookie: null });
});

it("limits sign-in and token issuance before contacting the provider or creating a token", async () => {
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
  const first = await POST(new Request(origin, { method: "POST" }));
  expect(first.status).toBe(401);
  expect((await POST(new Request(origin, { method: "POST" }))).status).toBe(429);
  expect((await startBrowserLogin(browser())).status).toBe(429);
});

it("requires a browser and same origin for token changes, and enforces both limits", async () => {
  const { cookie, user } = await account();
  const issue = (name: string, from = origin, authorization = "") => POST(new Request(origin, {
    method: "POST", headers: { cookie, authorization, origin: from }, body: JSON.stringify({ name }),
  }));
  for (const value of ["null", "", "https://other.example.test"]) expect((await issue("example", value)).status).toBe(401);
  for (const name of [" ", "a".repeat(81)]) expect((await issue(name)).status).toBe(400);
  const valid = await issue("a".repeat(80));
  expect(valid.status).toBe(201);
  const { token, id } = await valid.json();
  expect(id).toBe(sha256hex(token));
  const bearer = "Bearer " + token;
  // A token is recognised here, but only one with the power "sign-ins" may go on.
  expect((await GET(browser(cookie, bearer))).status).toBe(403);
  const child = await issue("child", origin, bearer);
  expect(child.status).toBe(403);
  expect(await child.json()).toMatchObject({ code: "insufficient_scope", scope: "sign-ins" });
  for (const [headers, status] of [
    [new Headers({ cookie, origin: "null" }), 401],
    [new Headers({ cookie, origin, authorization: bearer }), 403],
  ] as const) {
    const result = await DELETE(new Request(origin, { method: "DELETE", headers }), { params: Promise.resolve({ id }) });
    expect(result.status).toBe(status);
  }
  for (let index = 1; index < 100; index++) {
    await insertPublishToken({ id: sha256hex(randomUUID()), name: "fixture", userId: user.id, createdAt: Date.now() });
  }
  expect((await issue("extra")).status).toBe(400);
});
