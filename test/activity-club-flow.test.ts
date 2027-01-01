import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getDataStore } from "@/lib/data/store";
import { mintSession } from "@/lib/session";
import { opaqueViewerId } from "@/lib/data/levels";
import { memberRole } from "@/lib/rbac-access";
import { routes } from "../apps/api/src/http/listener";
import { member, origin } from "./remote-mcp/session";
import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();

it("runs a private club from chat to phone, including a correction and a member leaving", async () => {
  const owner = await member("host"), player = await member("player"), peer = await member("peer"), stranger = await member("other");
  const { slug, versionId } = await owner.ok("template_use", { id: "builtin-activity-club", request_id: "club-001" });
  const app = routes("", new AbortController().signal);
  const root = "/artifacts/" + slug;
  const request = async (who: typeof player, path: string, body?: object, method = body ? "POST" : "GET", headers = {}) =>
    app.request(origin + "/api/v1" + path, { headers: { ...who.headers, ...headers }, method, body: JSON.stringify(body) });
  async function json(response: Promise<Response>) {
    const res = await response;
    const data = await res.json();
    expect(res.ok, JSON.stringify(data)).toBe(true);
    return data;
  }
  for (const [who, email] of [[player, "player@example.test"], [peer, "peer@example.test"]] as const) {
    const { token } = await json(request(owner, root + "/app-access", { email }));
    const join = "/shares/" + token + "/join";
    expect((await request(stranger, join, { accountId: stranger.userId })).ok).toBe(false);
    expect(await json(request(who, join, { accountId: who.userId }))).toEqual({ slug });
  }
  const summary = { sport: "Run", day: "2026-12-28", minutes: 23 };
  const input = { id: "monday", ...summary, note: "Personal only" };
  const action = { slug, name: "logWorkout", input, operation_key: "run-monday-01" };
  const saved = await player.ok("action_run", action);
  expect(await player.ok("action_run", action)).toEqual(saved);
  const { path, version } = saved.writes[0];
  const personal = (body: object) => json(request(player, root + "/data/personal", body));
  const record = async () => (await personal({ action: "review" })).records[0];
  const review = await record();
  expect(review.preview.data).toEqual(summary);
  expect(review.path).toBe(path);
  const score = review.preview.path;
  const read = (who: typeof peer, address: string) => json(request(who, root + "/data/read", { action: "get", path: address }));
  for (const who of [owner, peer]) expect((await read(who, path)).document).toBeNull();
  expect((await read(peer, score)).document).toBeNull();
  await personal({ action: "share", path, review: review.review });
  expect((await read(peer, score)).document.data).toEqual(summary);
  expect((await request(stranger, root + "/data")).ok).toBe(false);
  const data = root + "/data?version_id=" + versionId;
  const binding = (await request(player, data)).headers.get(dataPageWriteHeader);
  expect(binding).toBeTruthy();
  const update = { action: "batch", writes: [{ action: "set", path, data: { ...input, minutes: 18 }, if_version: version }] };
  const submit = () => json(request(player, root + "/data/write?version_id=" + versionId, update, "POST", {
    [dataPageWriteHeader]: binding, "idempotency-key": "page:edit-monday",
  }));
  expect(await submit()).toEqual(await submit());
  expect((await read(peer, score)).document).toBeNull();
  expect((await player.ok("action_run", { slug, name: "getProgress" })).documents).toMatchObject([{ data: { minutes: 18 } }]);
  await personal({ action: "share", path, review: (await record()).review });
  await personal({ action: "withdraw", path, review: (await record()).review });
  expect((await read(peer, score)).document).toBeNull();
  const store = getDataStore();
  const get = store.get.bind(store);
  const readOnce = vi.spyOn(store, "get").mockImplementationOnce(async (...args) => {
    const doc = await get(...args);
    await json(request(player, root + "/app-access", { accountId: player.userId }, "DELETE"));
    return doc;
  });
  const revoked = await request(player, root + "/data/read", { action: "get", path });
  expect(readOnce).toHaveBeenCalled();
  readOnce.mockRestore();
  expect(revoked.status).toBe(404);
  expect(await revoked.text()).not.toContain(input.note);

  const describe = store.describe.bind(store);
  const describeOnce = vi.spyOn(store, "describe").mockImplementationOnce(async (...args) => {
    const snapshot = await describe(...args);
    await rbacQuery("UPDATE sessions SET revoked_at=$1 WHERE user_id=$2", [Date.now(), peer.userId]);
    return snapshot;
  });
  const expired = await request(peer, data);
  expect(describeOnce).toHaveBeenCalled();
  describeOnce.mockRestore();
  expect(expired.ok).toBe(false);
  expect(expired.headers.has(dataPageWriteHeader)).toBe(false);
  expect((await request(player, data)).ok).toBe(false);
  expect((await request(player, root + "/actions/run", { name: "getProgress" })).ok).toBe(false);
});

it("lets a named guest review and withdraw a result without a workspace role", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "example.test");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const owner = await member("host");
  const { slug, versionId } = await owner.ok("template_use", { id: "builtin-activity-club", request_id: "guest-001" });
  const app = routes("", new AbortController().signal);
  const email = "guest@elsewhere.test";
  const guest = await upsertUser({ authProvider: "fixture", providerSubject: "guest", email, emailVerified: true });
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [guest.id]);
  await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [guest.id]);
  const session = await mintSession(new Request(origin), guest.id);
  const headers = { origin, cookie: session.cookie.split(";")[0], "content-type": "application/json" };
  const root = "/artifacts/" + slug;
  const post = async (path: string, body: object, as = headers) => {
    const res = await app.request(origin + "/api/v1" + path, { headers: as, method: "POST", body: JSON.stringify(body) });
    const result = await res.json();
    expect(res.ok, path + " " + JSON.stringify(result)).toBe(true);
    return result;
  };
  const { token } = await post(root + "/app-access", { email }, owner.headers);
  await post("/shares/" + token + "/join", { accountId: guest.id });
  expect(await memberRole("init", guest.id)).toBeFalsy();
  const data = root + "/data";
  const status = await post(data + "/runtime?version_id=" + versionId, { action: "permissions" });
  expect(status.alerts).toBe("granted");
  const path = "data/users/" + (await opaqueViewerId("init", guest.id)) + "/private/activities/one";
  await post(data + "/write", { action: "set", path, data: { sport: "Walk", day: "2026-12-31", minutes: 25 } });
  const review = async () => (await post(data + "/personal", { action: "review" })).records[0].review;
  await post(data + "/personal", { action: "share", path, review: await review() });
  await post(data + "/personal", { action: "withdraw", path, review: await review() });
});
