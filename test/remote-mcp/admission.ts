import { expect, it, vi } from "vitest";
import { POST as issue, GET as list, DELETE } from "@/lib/application/identity/tokens";
import { POST as allocate } from "@/lib/application/uploads";
import { __resetRateLimitForTests, checkRateLimit, withRateLimitChecked } from "@/lib/ratelimit";
import { account, bearer, draft, file, jsonHeaders, member, origin, post, rpc, streamHeaders, tokenUrl } from "./session";

function remove(id: string, headers: HeadersInit) {
  return DELETE(new Request(tokenUrl + "/" + id, { method: "DELETE", headers }), { params: Promise.resolve({ id }) });
}

it("requires credentials even for an empty envelope", async () => {
  expect((await post({})).status).toBe(401);
});

it("accepts browser sessions for token management only", async () => {
  const { headers } = await account();
  expect((await list(new Request(tokenUrl, { headers }))).status).toBe(200);
  expect((await post({ cookie: headers.cookie })).status).toBe(401);
});

it("refuses session authentication on a negotiated stream", async () => {
  const { headers } = await account();
  expect((await post({ ...headers, ...streamHeaders })).status).toBe(401);
});

it("denies an unissued bearer", async () => {
  const result = await post(bearer("unregistered"));
  expect(result.status).toBe(401);
  expect(await result.json()).toMatchObject({ code: "invalid_token" });
});

it("refuses a foreign origin even with a fresh personal token", async () => {
  const { token } = await account();
  const headers = { ...bearer(token), origin: "https://elsewhere.example.test" };
  const response = await post(headers);
  expect(response.status).toBe(403);
});

it("rejects a cross-origin tool call on a negotiated stream", async () => {
  const { token } = await account();
  const response = await post({ ...streamHeaders, ...bearer(token), origin: "https://elsewhere.example.test" }, rpc("connection"));
  expect(response.status).toBe(403);
});

it("never exchanges a personal token for another", async () => {
  const { token } = await account();
  const headers = { origin, ...bearer(token), "content-type": "application/json" };
  const result = await issue(new Request(tokenUrl, { method: "POST", headers, body: JSON.stringify({ name: "copy" }) }));
  expect(result.status).toBe(403);
  expect(await result.json()).toMatchObject({ code: "insufficient_scope", scope: "sign-ins" });
});

it("checks revocation again on an established transport", async () => {
  const session = await member();
  expect((await remove(session.id, session.headers)).status).toBe(200);
  await expect(session.invoke("connection")).rejects.toThrow(/invalid, expired or revoked/);
});

it("hides a token from another account trying to revoke it", async () => {
  const session = await member();
  const other = await account("visitor");
  expect((await remove(session.id, other.headers)).status).toBe(404);
  expect((await session.ok("connection")).user.id).toBe(session.userId);
});

it.each(["x".repeat(5000), "風".repeat(1800)])("counts token request bytes without a declared length %#", async name => {
  const { headers } = await account();
  const request = new Request(tokenUrl, { method: "POST", headers, body: JSON.stringify({ name }) });
  expect(request.headers.has("content-length")).toBe(false);
  expect((await issue(request)).status).toBe(413);
});

it("refuses the first byte beyond the two MiB transport limit", async () => {
  const { token } = await account();
  const tooLong = "r".repeat(2 ** 21 + 1);
  expect((await post({ ...bearer(token), ...jsonHeaders }, tooLong)).status).toBe(413);
});

it("rejects malformed JSON on an authenticated connection", async () => {
  expect((await post({ ...bearer((await account()).token), ...streamHeaders }, "{")).status).toBe(400);
});

it("requires a session before allocating space under login policy", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
  const response = await allocate(new Request(origin + "/api/v1/uploads", { method: "POST", body: "{}" }));
  expect(response.status).toBe(401);
});

function metered(burst?: number) {
  __resetRateLimitForTests();
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  if (burst) vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", String(burst));
}

it("meters the thirteenth unknown credential before lookup", async () => {
  metered(1);
  const headers = { ...bearer("not-issued"), "x-real-ip": "192.0.2.99" };
  for (let count = 0; count < 12; ++count) expect((await post(headers)).status).toBe(401);
  expect((await post(headers)).status).toBe(429);
});

it("charges two positions for a pair of tools in one request", async () => {
  const headers = { ...streamHeaders, ...bearer((await account()).token) };
  metered(2);
  const messages = [21, 22, 23].map(id => rpc("folders", {}, id));
  expect((await post(headers, messages.slice(0, 2))).status).toBe(200);
  expect((await post(headers, messages[2])).status).toBe(429);
});

it("says that a batch can never pass instead of asking to wait, and charges nothing for it", async () => {
  const headers = { ...streamHeaders, ...bearer((await account()).token) };
  metered(2);
  const messages = [21, 22, 23].map(id => rpc("folders", {}, id));
  const refused = await post(headers, messages);
  expect([refused.status, refused.headers.get("retry-after"), await refused.json()]).toEqual([400, null, { code: "batch_too_large", error: expect.stringContaining("at most 2 at a time") }]);
  expect((await post(headers, messages.slice(0, 2))).status).toBe(200);
  // File parts have twelve times the room.
  const parts = Array.from({ length: 25 }, (_, id) => rpc("upload_write", {}, id + 31));
  expect((await post(headers, parts.slice(1))).status).toBe(200);
  expect(await (await post(headers, parts)).json()).toMatchObject({ code: "batch_too_large", error: expect.stringContaining("at most 24 at a time") });
  vi.stubEnv("RESLOPE_RATE_LIMIT", "off");
  expect((await post(headers, messages)).status).toBe(200);
});

it("lets a batch through after the wait it was told, and takes no places before", async () => {
  const headers = { ...streamHeaders, ...bearer((await account()).token) };
  metered(3);
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "4");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const messages = [21, 22, 23].map(id => rpc("folders", {}, id));
    expect((await post(headers, messages.slice(0, 2))).status).toBe(200);
    const refused = await post(headers, messages);
    expect([refused.status, refused.headers.get("retry-after")]).toEqual([429, "30"]);
    expect((await post(headers, messages[0])).status).toBe(200);
    vi.setSystemTime(Date.now() + 30_000);
    const again = await post(headers, messages);
    expect([again.status, again.headers.get("retry-after")]).toEqual([429, "15"]);
    vi.setSystemTime(Date.now() + 15_000);
    expect((await post(headers, messages)).status).toBe(200);
  } finally { vi.useRealTimers(); }
});

it("accounts for a dispatched search exactly once", async () => {
  const { ok, invoke } = await member();
  metered(2);
  for (let count = 0; count < 2; ++count) await ok("find", { query: "harbour" });
  await expect(invoke("find", { query: "harbour" })).rejects.toThrow();
});

it("allows five MiB of file blocks under the transfer budget", async () => {
  const session = await member();
  metered();
  const upload = await draft(session);
  const part = file(Buffer.alloc(2 ** 18, 32));
  for (let index = 0; index < 20; index++) await upload.write({ ...part, index, final: index === 19 });
  await session.ok("publish", { upload_id: upload.upload_id, share: false });
});

it("charges a secret even when the outer call already paid for dispatch", () => {
  metered();
  const request = new Request(origin);
  withRateLimitChecked(() => {
    const charge = (key?: string) => checkRateLimit(request, 0, key, 1);
    for (let i = 0; i < 3; ++i) charge();
    charge("share:invitation");
    expect(() => charge("share:invitation")).toThrow("Too many requests");
  });
});
