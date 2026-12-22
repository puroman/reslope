import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { getSession, revokeUserSessions } from "@/lib/db-accounts";
import { clearSessionCookies, endSession, isSameOrigin, mintSession, resolveSession } from "@/lib/session";
import { browserAccounts, current, identify, member, origin, pair, signIn, visit } from "./fixtures/browser-account";

browserAccounts();

it.each([
  ["https://desk.example", "__Host-reslope_session", true],
  ["http://desk.example", "reslope_session", true],
  ["https://desk.example", "__Host-reslope_session", false],
  ["http://desk.example", "reslope_session", false],
] as const)("issues and retires %s cookie %s (public URL configured = %s)", async (url, name, pinned) => {
  if (pinned) vi.stubEnv("RESLOPE_PUBLIC_URL", url);
  const request = new Request(url);
  const owner = await member();
  const { cookie, session } = await mintSession(request, owner.id);
  const [field, ...attributes] = cookie.split("; ");
  expect(field.split("=")[0]).toBe(name);
  expect(attributes).toEqual(["Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=2592000",
    ...(url.startsWith("https:") ? ["Secure"] : [])]);
  const followUp = new Request(url, { headers: { cookie: field } });
  expect(await resolveSession(followUp)).toMatchObject({ id: session.id, userId: owner.id });
  const cleared = clearSessionCookies(request);
  expect(cleared[0]).toMatch(new RegExp("^" + name + "="));
  for (const line of cleared) expect(line).toContain("Max-Age=0");
});

it("indexes the browser secret by its digest alone", async () => {
  const { session, cookie } = await mintSession(visit(), (await member()).id);
  const value = decodeURIComponent(pair(cookie).slice(cookie.indexOf("=") + 1));
  expect(session.id).not.toBe(value);
  expect(session.id).toBe(createHash("sha256").update(value).digest("hex"));
  expect(await getSession(value)).toBeNull();
  expect(await getSession(session.id)).toMatchObject({ userId: session.userId });
});

it("renews active days without extending the 90 day deadline", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const device = await signIn((await member()).id);
  const day = 86_400_000;
  expect(device.expiresAt).toBeLessThan(device.absoluteExpiresAt);
  expect(device.absoluteExpiresAt).toBe(device.createdAt + 90 * day);
  for (const elapsed of [22, 44, 66, 88]) {
    vi.setSystemTime(device.createdAt + elapsed * day);
    const expiresAt = Math.min(Date.now() + 30 * day, device.absoluteExpiresAt);
    expect((await identify(device.credential))?.expiresAt).toBe(expiresAt);
    expect((await getSession(device.id))?.expiresAt).toBe(expiresAt);
  }
  vi.setSystemTime(device.absoluteExpiresAt);
  expect(await identify(device.credential)).toBeNull();
});

it.each([0, 1])("ends other devices for just the chosen member, keeping device %i", async index => {
  const { id } = await member();
  const devices = [await signIn(id), await signIn(id)];
  const here = devices[index], away = devices[1 - index], neighbor = await signIn((await member()).id);
  expect(await revokeUserSessions(id, here.id)).toBe(1);
  expect(await identify(away.credential)).toBeNull();
  for (const device of [here, neighbor]) expect((await identify(device.credential))?.id).toBe(device.id);
});

it("invalidates a working credential when its holder signs out", async () => {
  const { credential, id } = await signIn((await member()).id);
  expect((await identify(credential))?.id).toBe(id);
  await endSession(visit(credential));
  expect(await identify(credential)).toBeNull();
});

it("prefers the chosen account and signs out both accounts together", async () => {
  const quiet = await signIn((await member()).id, "automatic");
  const chosen = await signIn((await member()).id);
  expect((await identify(quiet.credential))?.userId).toBe(quiet.userId);
  expect((await identify(quiet.credential, chosen.credential))?.userId).toBe(chosen.userId);
  await endSession(visit([quiet.credential, chosen.credential].join("; ")));
  for (const device of [quiet, chosen]) expect(await identify(device.credential)).toBeNull();
});

it.each([
  ["opted out", current.optOut + "=1", "credential"],
  ["unknown manual session", current.session + "=expired", "credential"],
  ["empty manual session beside a legacy login", current.session + "=", "legacy"],
] as const)("blocks automatic access when %s", async (_, blocker, field) => {
  const login = await signIn((await member()).id, "automatic");
  expect(await identify(login[field], blocker)).toBeNull();
});

describe.each(["session", "automatic"] as const)("%s cookie selection", kind => {
  it("uses the current name in either header order", async () => {
    const { legacy } = await signIn((await member()).id, kind);
    const { credential, id } = await signIn((await member()).id, kind);
    expect((await identify(credential, legacy))?.id).toBe(id);
    expect((await identify(legacy, credential))?.id).toBe(id);
  });

  it.each(["credential", "legacy"] as const)("requires the TLS prefix for %s", async field => {
    const login = await signIn((await member()).id, kind);
    expect((await identify(login[field]))?.id).toBe(login.id);
    expect(await identify(login[field].replace("__Host-", ""))).toBeNull();
  });

  it("rejects a second value even after a valid one", async () => {
    const login = await signIn((await member()).id, kind);
    expect(await identify(login.credential, current[kind] + "=extra")).toBeNull();
  });

  it.each(["empty", "malformed", "unknown", "duplicate", "revoked"])("blocks legacy fallback for %s input", async reason => {
    const { legacy } = await signIn((await member()).id, kind);
    const { credential } = await signIn((await member()).id, kind);
    const name = current[kind] + "=";
    if (reason === "revoked") await endSession(visit(credential));
    const value = new Map([
      ["empty", name], ["malformed", name + "%"], ["unknown", name + "missing"],
      ["duplicate", name + "other; " + credential], ["revoked", credential],
    ]);
    const selected = value.get(reason)!;
    expect(await identify(legacy, selected)).toBeNull();
    expect(await identify(selected, legacy)).toBeNull();
    expect(await identify(legacy)).not.toBeNull();
  });
});

it.each([
  ["our address", origin, true],
  ["no header", undefined, false],
  ["sandbox", "null", false],
  ["foreign site", "https://reader.example", false],
  ["longer hostname", origin + ".invalid", false],
] as const)("compares the entire origin for %s", (_, value, allowed) => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  const request = visit();
  if (value !== undefined) request.headers.set("origin", value);
  expect(isSameOrigin(request)).toBe(allowed);
});
