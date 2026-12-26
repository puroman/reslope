import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as account } from "@/lib/application/identity";
import { finishBrowserLogin, logout, startBrowserLogin } from "@/lib/application/identity/browser";
import { getSession, revokeBrowserSessions, touchSession } from "@/lib/db-accounts";
import { beginLogin } from "@/lib/oidc";
import { handleOidcCallback } from "@/lib/oidc-callback";
import * as limits from "@/lib/ratelimit";
import { mintSession, resolveSession } from "@/lib/session";
import { current, identify, member, mountAt, origin, pair, previous, signIn, visit } from "./fixtures/browser-account";
import { loginProvider } from "./fixtures/login-provider";

const provider = loginProvider();
const bookmark = "/me?sort=new#drafts";
const alias = "/v1/access/auth/oauth/callback";
const destination = (response: Response) => response.headers.get("location");
const parameters = (response: Response) => new URL(destination(response)!).searchParams;
const cookies = (response: Response) => response.headers.getSetCookie().join("\n");
const noLogin = (response: Response) => expect(cookies(response)).not.toMatch(/_(sso_)?session=/);
type Mode = "silent" | "manual" | "switch";

// Tabs share cookie updates, but the caller chooses when a response arrives.
class Browser {
  fields = new Map<string, string>();
  sendOriginOnGet = false;
  sendEmptyCookie = false;

  store(line: string) {
    const field = pair(line);
    const name = field.split("=")[0];
    if (line.includes("Max-Age=0")) this.fields.delete(name);
    else this.fields.set(name, field);
  }

  receive(response: Response) {
    for (const line of response.headers.getSetCookie()) this.store(line);
    return response;
  }

  request(path: string, extra: string[] = [], method = "GET") {
    const cookie = [...this.fields.values(), ...extra].join("; ");
    const headers = new Headers();
    if (cookie || this.sendEmptyCookie) headers.set("cookie", cookie);
    if (method === "POST" || this.sendOriginOnGet) headers.set("origin", origin);
    return new Request(origin + process.env.RESLOPE_BASE_PATH + path, { method, headers });
  }

  async open(mode: Mode, target = "/me") {
    const query = new URLSearchParams({ return_to: target });
    if (mode !== "manual") query.set(mode === "silent" ? "silent" : "switch_account", "1");
    return this.receive(await startBrowserLogin(this.request("/api/auth/login?" + query)));
  }

  // Start both tabs before either sees the other's pending login.
  async independent(mode: Mode, target = "/me") {
    const flow = await beginLogin(visit(), target, mode === "silent", mode === "switch");
    this.store(flow.cookie);
    return new URL(flow.url).searchParams;
  }

  callback(flow: URLSearchParams, result: string | null = provider.authorize(flow), extra: string[] = [], path = "/api/auth/callback") {
    const query = new URLSearchParams({ state: flow.get("state")! });
    if (result) query.set("code", result);
    else query.set("error", flow.get("prompt") === "none" ? "login_required" : "access_denied");
    return this.request(path + "?" + query, extra);
  }

  async complete(request: Request) {
    return this.receive(await finishBrowserLogin(request));
  }

  async leave() {
    const response = this.receive(await logout(this.request("/api/v1/auth/logout", [], "POST")));
    expect(response.status).toBe(200);
    return response;
  }

  session() { return resolveSession(this.request("/api/v1/auth/me")); }

  async profile() {
    const response = await account(this.request("/api/v1/auth/me"));
    expect(response.headers.getSetCookie()).toEqual([]);
    return response.json();
  }
}

let browser: Browser;
beforeEach(() => { browser = new Browser(); });

it.each([
  ["manual", null], ["silent", "none"], ["switch", "login"],
] as const)("selects the provider prompt for %s sign-in", async (mode, prompt) => {
  expect(parameters(await browser.open(mode)).get("prompt")).toBe(prompt);
});

it("creates a usable automatic session through the callback alias", async () => {
  const flow = await browser.independent("silent", bookmark);
  const code = provider.authorize(flow, { email_verified: true });
  const response = await browser.complete(browser.callback(flow, code, [], alias));
  expect(response.status).toBe(302);
  expect(destination(response)).toBe(origin + bookmark);
  expect(browser.fields.has(current.automatic)).toBe(true);
  expect(await browser.session()).not.toBeNull();
});

it("returns a bound refusal to its saved bookmark with a retry delay", async () => {
  const flow = await browser.independent("silent", bookmark);
  const response = await handleOidcCallback(browser.callback(flow, null));
  expect(destination(response)).toBe(origin + bookmark);
  noLogin(response);
  expect(cookies(response)).toContain(current.retry + "=1");
});

it("spends a denied silent request exactly once", async () => {
  const flow = await browser.independent("silent");
  const request = browser.callback(flow, null);
  await handleOidcCallback(request);
  await expect(handleOidcCallback(request)).rejects.toThrow(/already used/);
});

it("rejects a denial carrying a return path without a browser binding", async () => {
  const flow = await browser.independent("silent");
  const query = new URLSearchParams({ state: flow.get("state")!, error: "login_required", return_to: "//other.example" });
  await expect(handleOidcCallback(new Request(origin + "/api/auth/callback?" + query))).rejects.toThrow(/missing/);
});

it.each([
  { reason: "opt out during sign-in", claims: {} },
  { reason: "mismatched nonce", claims: { nonce: "different" } },
  { reason: "empty subject", claims: { sub: "" } },
  { reason: "missing subject", claims: { sub: undefined } },
])("keeps the browser anonymous after $reason", async ({ reason, claims }) => {
  const flow = await browser.independent("silent");
  if (reason === "opt out during sign-in") browser.store(current.optOut + "=1");
  const response = browser.receive(await handleOidcCallback(browser.callback(flow, provider.authorize(flow, claims))));
  expect(destination(response)).toBe(origin + "/me");
  noLogin(response);
  expect(await browser.session()).toBeNull();
  expect(provider.forms).toHaveLength(reason === "opt out during sign-in" ? 0 : 1);
});

it("requires a deliberate prompt until an opted-out visitor completes sign-in", async () => {
  browser.store(current.optOut + "=1");
  const skipped = await browser.open("silent");
  expect(destination(skipped)).toBe(origin + "/me");
  const prompted = await browser.open("manual");
  expect(parameters(prompted).get("prompt")).toBe("login");
  for (const result of [skipped, prompted]) expect(cookies(result)).not.toContain(current.optOut + "=");
});

it("delays another silent attempt after discovery goes offline", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  const response = await browser.open("silent");
  expect(destination(response)).toBe(origin + "/me");
  expect(cookies(response)).toContain(current.retry + "=1");
});

it("routes simultaneous guest denials to their own tabs and retires both bindings", async () => {
  const pages = [bookmark, "/explore"];
  const starts = await Promise.all(pages.map(page => browser.open("silent", page)));
  for (const [index, response] of starts.entries()) {
    const end = await browser.complete(browser.callback(parameters(response), null));
    expect(end.status).toBe(302);
    expect(destination(end)).toBe(origin + pages[index]);
    noLogin(end);
  }
  expect([...browser.fields.keys()].filter(name => name.includes("oidc_flow"))).toEqual([]);
});

it.each(["denial", "same account", "different account"])("finishes a manual tab after a silent %s", async outcome => {
  const manual = await browser.independent("manual");
  const silent = parameters(await browser.open("silent", "/"));
  const sub = randomUUID();
  const code = outcome === "denial" ? null : provider.authorize(silent, { sub, sid: "one-provider-session" });
  await browser.complete(browser.callback(silent, code));
  const automatic = await browser.session();
  expect(Boolean(automatic)).toBe(outcome !== "denial");
  const remote = automatic && await mintSession(visit(), automatic.userId, { automatic: true, oidcSid: "one-provider-session" });

  const selected = outcome === "same account" ? sub : randomUUID();
  const result = await browser.complete(browser.callback(manual, provider.authorize(manual, { sub: selected })));
  expect(destination(result)).toBe(origin + "/me?welcome=0");
  expect(browser.fields.has(current.session)).toBe(true);
  expect(browser.fields.has(current.automatic)).toBe(false);
  const chosen = (await browser.session())!;
  expect(chosen).not.toBeNull();
  expect((await getSession(chosen.id))?.revokedAt).toBeNull();
  if (automatic) {
    expect(chosen.userId === automatic.userId).toBe(outcome === "same account");
    expect((await getSession(automatic.id))?.revokedAt).toEqual(expect.any(Number));
  }
  await browser.leave();
  expect((await getSession(chosen.id))?.revokedAt).toEqual(expect.any(Number));
  if (automatic && remote) {
    expect((await getSession(automatic.id))?.revokedAt).toEqual(expect.any(Number));
    expect((await getSession(remote.session.id))?.revokedAt).toBeNull();
  }
});

it.each(["manual", "switch", "failed"] as const)("limits revocation on a %s callback", async action => {
  const { id } = await member();
  const personal = await signIn(id);
  const recent = await signIn(id, "automatic");
  const prior = await signIn(id, "automatic");
  const flow = await browser.independent(action === "switch" ? "switch" : "manual");
  const code = provider.authorize(flow, action === "failed" ? { nonce: "unrelated" } : {});
  const response = await browser.complete(browser.callback(flow, code, [personal.credential, recent.credential, prior.legacy]));
  expect(response.status).toBe(action === "failed" ? 400 : 302);
  if (action === "failed") expect(response.headers.getSetCookie()).toEqual([]);
  for (const login of [recent, prior, personal]) {
    const ended = action === "switch" || (action === "manual" && login !== personal);
    expect((await getSession(login.id))?.revokedAt).toEqual(ended ? expect.any(Number) : null);
  }
});

it("discards a silent result when a manual session already arrived", async () => {
  const earlier = await browser.independent("silent");
  const chosen = await browser.independent("manual");
  // The manual tab did not send the silent binding, so it could not cancel that exchange.
  const manual = browser.callback(chosen);
  manual.headers.set("cookie", browser.fields.get(current.flow)!);
  browser.receive(await handleOidcCallback(manual));
  const selected = (await browser.session())!;
  expect(selected).not.toBeNull();
  const late = browser.receive(await handleOidcCallback(browser.callback(earlier)));
  expect(destination(late)).toBe(origin + "/me");
  noLogin(late);
  expect((await browser.session())?.id).toBe(selected.id);
});

it.each([true, false])("delivers a completed silent response after switching (sign out %s)", async signOut => {
  browser.sendOriginOnGet = true;
  const silent = await browser.independent("silent");
  const manual = await browser.independent("switch");
  const delayed = await handleOidcCallback(browser.callback(silent));
  expect(cookies(delayed)).toContain(current.automatic + "=");
  await browser.complete(browser.callback(manual));
  const chosen = (await browser.session())!;
  expect(chosen).not.toBeNull();
  if (signOut) await browser.leave();
  browser.receive(delayed);
  expect((await browser.session())?.id ?? null).toBe(signOut ? null : chosen.id);
});

describe.each([
  { deployment: "at the root", mount: "", publicPath: "" },
  { deployment: "under a prefix", mount: "/shelf", publicPath: "/shelf" },
  { deployment: "under a prefix with a root public URL", mount: "/shelf", publicPath: "" },
])("Sign-in $deployment", ({ mount, publicPath }) => {
  beforeEach(() => {
    mountAt(mount);
    vi.stubEnv("RESLOPE_PUBLIC_URL", origin + publicPath);
  });

  it.each(["manual", "switch", "logout", "manual then logout"])("cancels a pending exchange on %s", async action => {
    browser.sendOriginOnGet = true;
    const silent = await browser.independent("silent");
    const chosen = await browser.independent(action === "switch" ? "switch" : "manual");
    let resume!: () => void, started!: () => void;
    const hold = new Promise<void>(resolve => { resume = resolve; });
    const waiting = new Promise<void>(resolve => { started = resolve; });
    const code = provider.authorize(silent, {}, () => { started(); return hold; });
    const pending = handleOidcCallback(browser.callback(silent, code));
    await waiting;
    let expected: string | null = null;
    try {
      if (action !== "logout") {
        expect((await browser.complete(browser.callback(chosen))).status).toBe(302);
        expected = (await browser.session())!.id;
      }
      if (action.endsWith("logout")) {
        await browser.leave();
        expected = null;
      }
    } finally {
      resume();
    }
    noLogin(browser.receive(await pending));
    expect((await browser.session())?.id ?? null).toBe(expected);
  });

  const paths = ["/..//away.example", "/%2e%2e//away.example", "/docs/..//away.example", "/docs/.%2e//away.example"];
  const returns = [...new Set([...paths, ...paths.map(path => mount + path), mount + bookmark])];
  const fallbacks = [
    { reason: "opt out", cookie: "opt-out marker" },
    { reason: "retry", cookie: "retry marker" },
    { reason: "active account", cookie: "session" },
    ...["offline provider", "rate limit"].flatMap(reason => [
      { reason, cookie: "absent" }, { reason, cookie: "empty" },
    ]),
  ];
  describe.each(fallbacks)("Automatic return after $reason with Cookie $cookie", ({ reason, cookie }) => {
    it.each(returns)("keeps %s on this origin", async target => {
      browser.sendEmptyCookie = cookie === "empty";
      if (reason === "opt out") browser.store(current.optOut + "=1");
      if (reason === "retry") browser.store(current.retry + "=1");
      if (reason === "active account") browser.store((await signIn((await member()).id)).credential);
      if (reason === "offline provider") vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
      if (reason === "rate limit") vi.spyOn(limits, "checkRateLimit").mockImplementation(() => { throw new limits.RateLimitError(1); });
      const response = await browser.open("silent", target);
      expect(response.status).toBe(302);
      expect(destination(response)).toBe(origin + mount + (target === mount + bookmark ? bookmark : "/"));
    });
  });

  it("keeps the current login until a switch is confirmed", async () => {
    const login = await signIn((await member()).id);
    browser.store(login.credential);
    const start = await startBrowserLogin(browser.request("/api/auth/login?switch_account=1"));
    expect(parameters(start).get("prompt")).toBe("login");
    expect((await browser.session())?.id).toBe(login.id);
  });

  it("rejects a request to switch and continue silently together", async () => {
    const response = await startBrowserLogin(browser.request("/api/auth/login?switch_account=1&silent=1"));
    expect(response.status).toBe(400);
    expect(destination(response)).toBeNull();
  });

  const target = mount + "/s/guide?version=v5&share=b%2Bc#part-7";
  const success = origin + target.replace("#", "&welcome=0#");

  async function switchAfterLogout() {
    const { id } = await member();
    const personal = await signIn(id), automatic = await signIn(id, "automatic");
    browser.store(personal.credential);
    browser.store(automatic.credential);
    expect(cookies(await browser.leave())).toContain(current.optOut + "=1; Path=/;");
    const start = await browser.open("switch", target);
    expect(parameters(start).get("prompt")).toBe("login");
    noLogin(start);
    async function ended() {
      for (const device of [personal, automatic]) expect(await identify(device.credential)).toBeNull();
      expect(await identify(personal.credential, automatic.credential)).toBeNull();
    }
    await ended();
    return { id, flow: parameters(start), ended };
  }

  it("resumes a shared link under the newly chosen account", async () => {
    const { flow, id, ended } = await switchAfterLogout();
    const response = await browser.complete(browser.callback(flow));
    expect(response.status).toBe(302);
    expect(destination(response)).toBe(success);
    expect(cookies(response)).toContain(current.optOut + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    expect(cookies(response)).toContain("reslope_auth_change=");
    expect(browser.fields.has(current.session)).toBe(true);
    expect((await identify(browser.fields.get(current.session)!))!.userId).not.toBe(id);
    await ended();
  });

  it.each(["denial", "invalid nonce"])("keeps a switch retry separate from silent login after %s", async reason => {
    const { flow, ended } = await switchAfterLogout();
    const code = reason === "denial" ? null : provider.authorize(flow, { nonce: "mismatch" });
    const response = await browser.complete(browser.callback(flow, code));
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain("switch_account=1");
    expect(page).toContain("return_to=" + encodeURIComponent(target));
    noLogin(response);
    expect(cookies(response)).not.toContain(current.optOut + "=");
    await ended();
    expect(destination(await startBrowserLogin(browser.request("/api/auth/login?silent=1")))).toBe(origin + mount + "/");
  });

  it.each(["success", "denial", "invalid nonce"])("refuses another use of switch state after %s", async outcome => {
    const { flow } = await switchAfterLogout();
    const code = outcome === "denial" ? null : provider.authorize(flow, outcome === "success" ? {} : { nonce: "mismatch" });
    const request = browser.callback(flow, code);
    expect((await browser.complete(request)).status).toBe(outcome === "success" ? 302 : 400);
    const replay = await finishBrowserLogin(request);
    expect(replay.status).toBe(400);
    expect(await replay.text()).toContain("already used");
  });

  it("adds the welcome marker before the fragment of an interactive return", async () => {
    const flow = await browser.independent("manual", target);
    const response = await browser.complete(browser.callback(flow));
    expect(response.status).toBe(302);
    expect(destination(response)).toBe(success);
  });

  it("offers the same shared link on a manual retry after denial", async () => {
    const flow = await browser.independent("manual", target);
    const response = await browser.complete(browser.callback(flow, null));
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain("return_to=" + encodeURIComponent(target));
    expect(html).not.toContain("switch_account=1");
  });
});

it("ends all presented manual credentials on direct switch, including duplicates and legacy names", async () => {
  const { id } = await member();
  const flow = await browser.independent("switch");
  const fields = [(await signIn(id)).legacy, (await signIn(id)).credential, current.session + "=%", (await signIn(id)).credential];
  const result = await browser.complete(browser.callback(flow, provider.authorize(flow), fields));
  expect(result.status).toBe(302);
  for (const field of fields) expect(await identify(field)).toBeNull();
  for (const name of [previous.session, previous.automatic, current.automatic]) {
    expect(result.headers.getSetCookie()).toContain(name + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
  }
  expect(browser.fields.has(current.session)).toBe(true);
  expect((await browser.session())!.userId).not.toBe(id);
});

it("skips automatic authentication with an active manual session", async () => {
  const login = await signIn((await member()).id);
  browser.store(login.credential);
  expect((await browser.profile()).user.id).toBe(login.userId);
  expect(destination(await browser.open("silent"))).toBe(origin + "/me");
  expect((await browser.profile()).user.id).toBe(login.userId);
  expect((await browser.session())?.id).toBe(login.id);
  expect(browser.fields.has(current.automatic)).toBe(false);
});

describe.each(["expired", "revoked", "unknown"])("Manual cookie is %s", state => {
  async function replacement() {
    const login = await signIn((await member()).id);
    if (state === "revoked") await revokeBrowserSessions([login.id]);
    if (state === "expired") await touchSession(login.id, Date.now() - 1, Date.now());
    browser.store(state === "unknown" ? current.session + "=absent" : login.credential);
    expect(await browser.profile()).toMatchObject({ user: null, autoLogin: true });
    const flow = parameters(await browser.open("silent"));
    const result = await browser.complete(browser.callback(flow));
    expect(result.status).toBe(302);
    expect(browser.fields.has(current.automatic)).toBe(true);
    expect((await browser.profile()).user.id).not.toBe(login.userId);
    return { login, result };
  }

  it("refuses to use the replacement with another stale credential", async () => {
    await replacement();
    browser.store(current.session + "=unrelated");
    expect((await browser.profile()).user).toBeNull();
  });

  it("respects a later explicit choice on delivery of the same response", async () => {
    const { login, result } = await replacement();
    browser.store((await signIn(login.userId)).credential);
    browser.receive(result);
    expect((await browser.profile()).user.id).toBe(login.userId);
  });
});
