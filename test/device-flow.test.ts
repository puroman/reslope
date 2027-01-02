import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import * as grants from "@/lib/db-accounts";
import { listSitesByOwner } from "@/lib/db-sites";
import { POST as copy } from "@/lib/application/fork";
import { POST as publish } from "@/lib/application/site-collection";
import { deviceApprove, devicePoll, deviceStart } from "@/lib/application/identity/linked-accounts";
import { hashTokenSecret } from "@/lib/publish-token";
import { csrfSafe, resolveSession } from "@/lib/session";
import { bearer, draft, home, member, post, separateAccounts, signInEnabled } from "./fixtures/agent-account";

separateAccounts();
const devices = home + "/api/v1/device/";
const articles = home + "/api/v1/artifacts";
const untitled = { mode: "paste", html: "<title>Field journal</title><p>Notes</p>" };
const enter = (user_code: string, headers: Record<string, string>) =>
  deviceApprove(post(devices + "approve", { user_code }, headers));
const collect = (device_code: string) => devicePoll(post(devices + "poll", { device_code }));

async function invite() {
  const response = await deviceStart(post(devices + "start", undefined));
  expect(response.status).toBe(200);
  return response.json() as Promise<{
    user_code: string; device_code: string; verification_url: string; verification_url_manual: string; user_message: string;
  }>;
}

async function pair() {
  const owner = await member();
  const { device_code, user_code } = await invite();
  expect((await enter(user_code, owner.headers)).status).toBe(200);
  const response = await collect(device_code);
  expect(response.status).toBe(200);
  const { status, token } = await response.json();
  expect(status).toBe("approved");
  const id = hashTokenSecret(token);
  return { owner, device_code, headers: bearer(token), revoke: () => grants.revokePublishToken(id, owner.id) };
}

describe("instructions for a second screen", () => {
  it("offers a direct link and a manual code with the same ten-minute deadline", async () => {
    const ticket = await invite();
    const code = ticket.user_code, manual = home + "/activate";
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(ticket).toMatchObject({ verification_url_manual: manual, verification_url: manual + "?code=" + code, expires_in: 600, interval: 5 });
    const lines = ticket.user_message.split("\n");
    expect(lines).toContain(ticket.verification_url);
    expect(lines.find(line => line.includes("10 minutes"))).toEqual(expect.stringContaining(manual));
    expect(ticket.user_message).toContain(code);
  });

  it("waits for the account holder and accepts lowercase entry without punctuation", async () => {
    const { device_code, user_code } = await invite(), owner = await member();
    expect(await (await collect(device_code)).json()).toEqual({ status: "pending" });
    expect((await enter(user_code.replace("-", "").toLowerCase(), owner.headers)).status).toBe(200);
    const result = await (await collect(device_code)).json();
    expect(result).toMatchObject({ status: "approved", user: { email: owner.email }, token: expect.stringMatching(/^ahp_/) });
    expect(await grants.getPublishToken(hashTokenSecret(result.token))).toMatchObject({ userId: owner.id });
  });

  it("keeps strangers from approving a pending request", async () => {
    expect((await enter((await invite()).user_code, { origin: home })).status).toBe(401);
  });
  it("an ordinary paired device cannot authorize a second one", async () => {
    const { headers } = await pair();
    const response = await enter((await invite()).user_code, { origin: home, ...headers });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "insufficient_scope", scope: "sign-ins" });
  });
  it("rejects approval submitted by another site", async () => {
    const { headers } = await member();
    expect((await enter((await invite()).user_code, { ...headers, origin: "https://outside.example.org" })).status).toBe(401);
  });
  it("distinguishes a short entry from a missing grant", async () => {
    expect((await enter("ABC", (await member()).headers)).status).toBe(400);
  });
  it("reports an unmatched eight-letter entry", async () => {
    const response = await enter("0000-0000", (await member()).headers);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "code_invalid" });
  });
});

describe("delivery of the device credential", () => {
  it.each(["", "not-issued"])("rejects the device secret %j", async code => {
    expect((await collect(code)).status).toBe(400);
  });
  it.each([600000, 600001])("reports expiry after %i milliseconds", async elapsed => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ticket = await invite();
    vi.setSystemTime(Date.now() + elapsed);
    expect(await (await collect(ticket.device_code)).json()).toEqual({ status: "expired" });
  });
  it("honors an earlier stored deadline even on a recently issued grant", async () => {
    const secret = randomUUID(), now = Date.now();
    await grants.insertDeviceGrant({
      deviceCode: hashTokenSecret(secret), userCode: "FJKT-RNWM", createdAt: now - 1000, expiresAt: now - 1,
    });
    expect(await (await collect(secret)).json()).toEqual({ status: "expired" });
  });
  it("cannot issue two credentials for one approval", async () => {
    const { owner, device_code } = await pair();
    expect((await collect(device_code)).status).toBe(400);
    expect(await grants.listPublishTokens(owner.id)).toHaveLength(1);
  });
  it("gives no credential to an account disabled after its approval", async () => {
    const owner = await member(), { device_code, user_code } = await invite();
    expect((await enter(user_code, owner.headers)).status).toBe(200);
    expect(await grants.setUserDisabled(owner.id, Date.now(), "Left the team")).toBe(true);
    const response = await collect(device_code);
    expect(response.status).toBe(400);
    expect(await response.json()).not.toHaveProperty("token");
    expect(await grants.listPublishTokens(owner.id)).toEqual([]);
  });
  it("refuses an approval that arrives while the account is disabled, also after it is enabled again", async () => {
    const owner = await member(), { device_code, user_code } = await invite();
    await grants.setUserDisabled(owner.id, Date.now(), "Lost laptop");
    expect(await grants.approveDeviceGrant(user_code, owner.id)).toBe(false);
    await grants.setUserDisabled(owner.id, null, null);
    expect(await (await collect(device_code)).json()).not.toHaveProperty("token");
    expect(await grants.listPublishTokens(owner.id)).toEqual([]);
    expect(await grants.approveDeviceGrant(user_code, owner.id)).toBe(true);
  });
  it("rolls back consumption if saving a token fails", async () => {
    const { id: userId } = await member();
    const { device_code, user_code } = await invite();
    const key = hashTokenSecret(device_code);
    expect(await grants.approveDeviceGrant(user_code, userId)).toBe(true);
    const duplicate = { id: randomUUID(), name: "気象台" };
    await grants.insertPublishToken({ ...duplicate, userId, createdAt: Date.now() });
    await expect(grants.redeemDeviceGrant(key, { ...duplicate, name: "観測所" })).rejects.toThrow();
    expect(await grants.getDeviceGrant(key)).toMatchObject({ status: "approved" });
    expect(await grants.redeemDeviceGrant(key, { id: randomUUID(), name: "再試行" })).toBe(userId);
    expect(await grants.getDeviceGrant(key)).toMatchObject({ status: "consumed" });
  });
});

describe("publishing from the terminal", () => {
  it("identifies a paired reader from the Authorization header alone", async () => {
    const { owner, headers } = await pair();
    expect(await resolveSession(new Request(articles, { headers }))).toMatchObject({
      userId: owner.id, id: expect.stringMatching(/^pt:/),
    });
  });
  it("records the first publication under the approving account", async () => {
    const { headers, owner } = await pair();
    const request = post(articles, draft, headers);
    expect(csrfSafe(request)).toBe(true);
    expect(await resolveSession(request)).toMatchObject({ userId: owner.id, id: expect.stringMatching(/^pt:/) });
    const response = await publish(request);
    expect(response.status).toBe(200);
    const { slug } = await response.json();
    expect(await listSitesByOwner(owner.id)).toContainEqual(expect.objectContaining({ slug, title: draft.title }));
  });
  it("requires an origin for a cookie-only write", async () => {
    expect(csrfSafe(post(articles, draft, { cookie: (await member()).headers.cookie }))).toBe(false);
  });
  it("invites an anonymous publisher to pair when sign-in is available", async () => {
    signInEnabled();
    const { notice } = await (await publish(post(articles, untitled))).json();
    expect(notice).toContain("/for-agents.md");
    expect(notice).toContain("/api/v1/device/start");
  });
  it("pairing removes the notice when publishing the same material again", async () => {
    signInEnabled();
    const visitor = await (await publish(post(articles, untitled))).json();
    const { headers, owner } = await pair();
    const response = await publish(post(articles, untitled, headers));
    expect(response.status).toBe(200);
    const signed = await response.json();
    expect(signed).not.toHaveProperty("notice");
    expect((await listSitesByOwner(owner.id)).map(site => site.slug)).toEqual([signed.slug]);
    expect(signed.slug).not.toBe(visitor.slug);
  });
  it("omits pairing advice without an identity provider", async () => {
    const response = await publish(post(articles, untitled));
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("notice");
  });
  it.each(["GET", "POST"])("distinguishes bearer syntax from a cookie on %s before credential lookup", method => {
    const request = (headers: Record<string, string>) =>
      method === "GET" ? new Request(articles, { headers }) : post(articles, draft, headers);
    expect(csrfSafe(request(bearer("ahp_example")))).toBe(true);
    expect(csrfSafe(request({ cookie: "reslope_session=s" }))).toBe(false);
  });
  it.each([false, true])("does not resolve a revoked key with a browser session present = %s", async withCookie => {
    const { owner, headers, revoke } = await pair();
    expect(await revoke()).toBe(true);
    expect(await resolveSession(new Request(home, { headers: withCookie ? { ...owner.headers, ...headers } : headers }))).toBeNull();
  });
  it("cannot publish anonymously by presenting a withdrawn key", async () => {
    const { headers, revoke } = await pair();
    expect((await publish(post(articles, draft, headers))).status).toBe(200);
    await revoke();
    expect((await publish(post(articles, draft, headers))).status).toBe(401);
  });
  it.each([false, true])("cannot copy after revocation with JSON content type = %s", async json => {
    const { headers, revoke } = await pair();
    const { slug } = await (await publish(post(articles, draft, headers))).json();
    await revoke();
    const url = articles + "/" + slug + "/fork";
    const request = json ? post(url, undefined, headers) : new Request(url, { method: "POST", headers });
    expect((await copy(request, { params: Promise.resolve({ slug }) })).status).toBe(401);
  });
});
