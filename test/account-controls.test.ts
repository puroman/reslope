// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AccountButton from "@reslope/ui/account-button";
import Settings from "@reslope/ui/account/settings";
import { ConfirmProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import { ThemeProvider } from "@reslope/ui/theme";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { translatorFor } from "@reslope/contracts/i18n";

const user = { id: "member", email: "sam@example.org", displayName: "Sam", avatarUrl: null };
const member = { user, oidcEnabled: true, isAdmin: false };
const guest = { ...member, user: null };
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const t = translatorFor("en");
const path = (route: string) => "/team" + route;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function show(children: ReactElement) {
  return act(async () => root.render(h(UiProvider, { children, path, t })));
}

function menu(props: Partial<ComponentProps<typeof AccountButton>> = {}) {
  return show(h(AccountButton, {
    variant: "avatar", path: "/", account: member, configured: true, hasSessionHint: true,
    loginHref: () => "/team/login", logoutAuth: vi.fn(), refreshAuth: vi.fn(),
    Link: attributes => h("a", attributes), ...props,
  }));
}

function button(name: string) {
  const match = [...host.querySelectorAll("button")].find(el => (el.getAttribute("aria-label") ?? el.textContent.trim()) === name);
  if (!match) throw new Error("Missing button " + name);
  return match;
}
const click = (name: string) => act(async () => button(name).click());
/** The account menu lies outside of the header. */
const accountMenu = () => document.querySelector<HTMLElement>(".auth-menu");
const entry = (name: string) => [...accountMenu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].find(el => el.textContent === name)!;
const press = (name: string) => act(async () => entry(name).click());

it("reserves the avatar during a check unless home can already offer sign-in", async () => {
  const account = { ...guest, loading: true };
  await menu({ account });
  expect(host.querySelector("[role=status]")?.getAttribute("aria-label")).toBe("Checking account");
  await menu({ account, hasSessionHint: false });
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/team/login");
  await menu({ account, path: "/account", hasSessionHint: false });
  expect(host.querySelector("a")).toBeNull();
  const refreshAuth = vi.fn();
  await menu({ account: { ...guest, error: true }, refreshAuth });
  await click("Check account again");
  expect(refreshAuth).toHaveBeenCalledOnce();
  await menu({ configured: false, account: { ...guest, oidcEnabled: false } });
  expect(host.querySelector("a,button")).toBeNull();
});

it("offers a local owner the menu without sign-out or another account", async () => {
  await menu({ configured: false, account: { ...member, oidcEnabled: false } });
  expect(host.querySelector("a,button")).toBeNull();
  await menu({ configured: false, account: { ...member, oidcEnabled: false, localOwner: true } });
  await click("Sam");
  expect(entry("Settings").getAttribute("href")).toBe("/account");
  expect(accountMenu()!.textContent).not.toMatch(/Sign out|Switch account/);
});

it("has the same menu for an administrator, and returns focus on Escape", async () => {
  await menu();
  await click("Sam");
  const lines = () => [...accountMenu()!.querySelectorAll("[role=menuitem]")].map(line => line.textContent);
  expect(lines()).toEqual(["Settings", "Switch account", "Sign out"]);
  expect(accountMenu()!.textContent).toContain(user.email);
  await menu({ account: { ...member, isAdmin: true } });
  expect(lines()).toEqual(["Settings", "Switch account", "Sign out"]);
  await act(async () => { entry("Settings").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(button("Sam"));
  expect(button("Sam").getAttribute("aria-expanded")).toBe("false");
});

it.each(["Switch account", "Sign out"])("blocks both actions until %s finishes and permits retry on failure", async action => {
  let fail!: () => void;
  const delayed = new Promise<void>((_, reject) => { fail = reject; });
  const logoutAuth = vi.fn(() => delayed);
  const loginHref = vi.fn(() => "/team/login?switch_account=1");
  await menu({ loginHref, logoutAuth });
  await click("Sam");
  await press(action);
  if (action === "Switch account") expect(loginHref).toHaveBeenCalledWith(undefined, true);
  else expect(loginHref).not.toHaveBeenCalled();
  expect(["Sign out", "Switch account"].every(name => entry(name).ariaDisabled === "true")).toBe(true);
  await press(action);
  expect(logoutAuth).toHaveBeenCalledOnce();
  await act(async () => fail());
  expect(accountMenu()!.querySelector("[role=alert]")?.textContent).toContain("Could not sign out");
  expect(["Sign out", "Switch account"].some(name => entry(name).ariaDisabled === "true")).toBe(false);
});

it("signs out before it goes to the login for another account", async () => {
  let done!: () => void;
  const logoutAuth = vi.fn(() => new Promise<void>(resolve => { done = resolve; }));
  await menu({ loginHref: (_returnTo, switching) => switching ? "#login-as-another" : "#login", logoutAuth });
  await click("Sam");
  await press("Switch account");
  expect(logoutAuth).toHaveBeenCalledOnce();
  expect(window.location.hash).toBe("");
  await act(async () => done());
  expect(window.location.hash).toBe("#login-as-another");
  window.location.hash = "";
});

type Answer = { status?: number; body: unknown } | "none";
const workspace = { id: "studio", name: "Studio", disabledAt: null };
const defaults = { policy: { audience: "tenant", comments: true }, tenantPolicy: { audience: "tenant", comments: true }, inherited: true, revision: "one" };
const nothing: Record<string, Answer> = {
  "/uploads/jobs": { body: { jobs: [] } }, "/me/adopt": { body: { sites: [] } },
  "/me/sharing/preferences": { body: { defaultTenant: workspace, tenants: [workspace] } },
  "/me/sharing/scopes": { body: { enabled: false } }, "/me/sharing/summary": { body: { sharedFolders: [], allShared: false } }, "/me/sharing/preferences?tenantId=studio": { body: defaults },
  "/me/connections": { body: { connections: [] } }, "/me/tokens": { body: { tokens: [] } },
};

/** Settings on a server that has only what the test names; `calls` holds what was changed. */
async function settings(answers: Record<string, Answer> = {}, { account = member as BrowserAccount, requested = null as string | null } = {}) {
  const now = { ...nothing, ...answers }, calls: [string, string, unknown][] = [], reads: string[] = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const limits: AbortController[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { limits.push(new AbortController()); return limits.at(-1)!.signal; });
  vi.stubGlobal("fetch", vi.fn(async (url: string, { method = "GET", body, signal }: RequestInit = {}) => {
    const route = url.replace("/team/api/v1", "");
    if (method === "GET") reads.push(route);
    else calls.push([method, route, body && JSON.parse(String(body))]);
    const answer = now[method === "GET" ? route : method + " " + route] ?? { status: 404, body: { error: "SQLITE_BUSY" } };
    if (answer === "none") return new Promise<Response>((_, reject) => { signal?.addEventListener("abort", () => reject(signal.reason)); });
    return Response.json(answer.body, { status: answer.status });
  }));
  await show(h(ThemeProvider, null, h(ConfirmProvider, null, h(Settings, { account, requested, onClaimed: vi.fn() }))));
  return { calls, reads, change: (more: Record<string, Answer>) => { Object.assign(now, more); },
    /** The longest wait for an answer ends. */
    timeUp: () => act(async () => { for (const limit of limits.splice(0)) limit.abort(new DOMException("Too late", "TimeoutError")); }) };
}
const refused = { status: 503, body: { error: "SQLITE_BUSY" } };
const headings = () => [...host.querySelectorAll("h2")].map(el => el.textContent);
const dialog = () => document.querySelector<HTMLElement>("[role=dialog],[role=alertdialog]")!;
const answer = (name: string) => act(async () => {
  [...dialog().querySelectorAll("button")].find(el => el.textContent === name)!.click();
});
const token = { id: "example", name: "Preview", createdAt: 1000, lastUsedAt: null };
const app = { clientName: "Studio", clientHost: "studio.example.org", scope: "artifacts:write", connectedAt: 1000, lastUsedAt: 2000 };

it("shows a signed-out visitor nothing that belongs to an account", async () => {
  const { reads } = await settings({}, { account: guest, requested: "tokens" });
  expect(headings()).toEqual(["Appearance"]);
  expect(new Set(reads)).toEqual(new Set(["/uploads/jobs"]));
});

it("adds uploads and browser artifacts only when there are some", async () => {
  await settings();
  expect(headings()).toEqual(["Appearance", "New artifacts", "Apps and tokens"]);
  await act(async () => root.unmount());
  root = createRoot(host);
  const job = { versionId: "ver_one", title: "Notes", status: "failed", stage: "failed", retryable: true, expiresAt: Date.now() + 60_000, targetSlug: null };
  await settings({
    "/uploads/jobs": { body: { jobs: [job, { ...job, versionId: "ver_two", title: "Finished", status: "completed" }] } },
    "/me/adopt": { body: { sites: [{ id: "a", slug: "a", title: "Draft" }] } },
  });
  expect(headings()).toEqual(["Appearance", "New artifacts", "Apps and tokens", "Failed uploads", "Made in this browser"]);
  expect(host.textContent).toContain("Notes");
  expect(host.textContent).not.toContain("Finished");
});

it.each([["sharing", "new-artifacts"], ["tokens", "apps"], ["connections", "apps"]])("opens the section that has %s now", async (requested, id) => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  await settings({}, { requested });
  expect(scroll).toHaveBeenCalledOnce();
  expect(document.activeElement!.id).toBe(id);
});

it("says once that something could not be loaded, hides it, and loads everything again", async () => {
  const { change } = await settings(Object.fromEntries(Object.keys(nothing).map(route => [route, refused])));
  expect(headings()).toEqual(["Appearance"]);
  expect(host.textContent).not.toMatch(/SQLITE|New token/);
  expect(host.textContent).toContain("Could not load some settings.");
  expect([...host.querySelectorAll("button")].filter(el => el.textContent === "Try again")).toHaveLength(1);
  change(nothing);
  await click("Try again");
  expect(headings()).toEqual(["Appearance", "New artifacts", "Apps and tokens"]);
  expect(host.textContent).not.toContain("could not be loaded");
});

it("says that the account changed when the server refuses the list of uploads", async () => {
  await settings({ "/uploads/jobs": { status: 409, body: { error: "Account changed" } } });
  expect(host.querySelector("[role=alert]")?.textContent).toBe("The signed-in account changed. Reload to see your uploads.");
  expect(button("Reload")).toBeDefined();
});

it("stops the name of a token at its limit", async () => {
  await settings();
  await click("New token");
  expect(document.querySelector<HTMLInputElement>("[role=dialog] input")!.maxLength).toBe(80);
});

const choose = (value: string) => act(async () => {
  const select = host.querySelector<HTMLSelectElement>("#new-artifacts select")!;
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
});

it("saves who can open new artifacts at once, and shows no old value after a failure", async () => {
  const { calls, change } = await settings();
  expect(host.textContent).toContain("Workspace default: ");
  change({ "PUT /me/sharing/preferences": { body: { ...defaults, policy: { audience: "private", comments: true }, inherited: false, revision: "two" } } });
  await choose("private");
  expect(calls).toEqual([["PUT", "/me/sharing/preferences", { tenantId: "studio", policy: { audience: "private", comments: true }, expectedRevision: "one" }]]);
  expect(host.textContent).toContain("Only you and administrators.");
  change({ "PUT /me/sharing/preferences": refused, "/me/sharing/preferences?tenantId=studio": { body: { ...defaults, policy: { audience: "private", comments: true }, inherited: false, revision: "two" } } });
  await choose("inherit");
  expect(calls.at(-1)).toEqual(["PUT", "/me/sharing/preferences", { tenantId: "studio", policy: null, expectedRevision: "two" }]);
  expect(host.querySelector("#new-artifacts [role=alert]")?.textContent).toContain("Could not save");
  change({ "/me/sharing/preferences": refused });
  await choose("private");
  expect(calls).toHaveLength(2);
  expect(host.querySelector("#new-artifacts select")).toBeNull();
  expect(host.querySelector("#new-artifacts [role=alert]")?.textContent).toContain("Could not save");
});

it("shows no value after a change without an answer until the server says what is true", async () => {
  const { change, timeUp } = await settings();
  change({ "PUT /me/sharing/preferences": "none" });
  await choose("private");
  change({ "/me/sharing/preferences": "none" });
  await timeUp();
  expect(host.querySelector("#new-artifacts select")).toBeNull();
  expect(host.querySelector("#new-artifacts [role=alert]")?.textContent).toContain("No answer from the server.");
  await timeUp();
  expect(host.querySelector("#new-artifacts select")).toBeNull();
  change(nothing);
  await click("Try again");
  expect(host.querySelector<HTMLSelectElement>("#new-artifacts select")!.value).toBe("inherit");
});

it.each([
  ["the audience", { body: { ...defaults, policy: { audience: "private", comments: true }, inherited: false } }, {}],
  ["back to the workspace default", { body: defaults }, {}],
  ["the workspace", { body: { ...defaults, policy: { audience: "anyone", comments: true }, inherited: false } }, { "/me/sharing/preferences": { body: { defaultTenant: { id: "lab", name: "Lab", disabledAt: null }, tenants: [{}] } } }],
])("saves nothing when another tab has changed %s, and shows that first", async (_what, own, elsewhere) => {
  const { calls, change } = await settings({ "/me/sharing/preferences?tenantId=studio": { body: { ...defaults, policy: { audience: "anyone", comments: true }, inherited: false } } });
  change({ "/me/sharing/preferences?tenantId=studio": own, "/me/sharing/preferences?tenantId=lab": own, ...elsewhere });
  await act(async () => host.querySelector<HTMLElement>("#new-artifacts [role=switch]")!.click());
  expect(calls).toEqual([]);
  expect(host.querySelector("#new-artifacts [role=alert]")?.textContent).toContain("changed somewhere else");
  expect(host.querySelector<HTMLSelectElement>("#new-artifacts select")!.value).toBe(own.body.inherited ? "inherit" : own.body.policy.audience);
});

it("saves nothing once a shared library decides, or when the default changed just before it was saved", async () => {
  const { calls, change } = await settings();
  change({ "PUT /me/sharing/preferences": { status: 409, body: {} } });
  await choose("private");
  expect(calls).toHaveLength(1);
  expect(host.querySelector("#new-artifacts [role=alert]")?.textContent).toContain("changed somewhere else");
  change({ "/me/sharing/scopes": { body: { enabled: true, policy: { audience: "anyone", comments: true } } } });
  await choose("private");
  expect(calls).toHaveLength(1);
  expect(host.querySelector("#new-artifacts")!.textContent).toMatch(/changed somewhere else.*Your shared library decides this.*Anyone with the link/);
});

it("offers no choice while a shared library decides, and says when a shared folder does", async () => {
  await settings({ "/me/sharing/scopes": { body: { enabled: true, policy: { audience: "anyone", comments: true } } } });
  expect(host.querySelector("#new-artifacts select, #new-artifacts [role=switch]")).toBeNull();
  expect(host.querySelector("#new-artifacts")!.textContent).toMatch(/Your shared library decides this\. To change it, run reslope folders share all\..*Anyone with the link/);
  await act(async () => root.unmount());
  root = createRoot(host);
  await settings({ "/me/sharing/summary": { body: { sharedFolders: ["f1"], allShared: false } } });
  expect(host.querySelector("#new-artifacts select")).not.toBeNull();
  expect(host.querySelector("#new-artifacts")!.textContent).toContain("A shared folder decides for what goes into it.");
});

it("names the workspace only for a person with more than one", async () => {
  await settings();
  expect(host.querySelector("#new-artifacts")!.textContent).not.toContain("in Studio");
  await act(async () => root.unmount());
  root = createRoot(host);
  await settings({ "/me/sharing/preferences": { body: { defaultTenant: workspace, tenants: [workspace, { ...workspace, id: "other" }] } } });
  expect(host.querySelector("#new-artifacts")!.textContent).toContain("Who can open them in Studio");
  await act(async () => root.unmount());
  root = createRoot(host);
  await settings({ "/me/sharing/preferences": { body: { defaultTenant: workspace, tenants: [workspace, { ...workspace, id: "other" }] } },
    "/me/sharing/scopes": { body: { enabled: true, policy: { audience: "tenant", comments: true } } } });
  expect(host.querySelector("#new-artifacts")!.textContent).toContain("Who can open them in Studio");
});

it("has the comments switch only beside an own choice", async () => {
  await settings();
  expect(host.querySelector("#new-artifacts [role=switch]")).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  await settings({ "/me/sharing/preferences?tenantId=studio": { body: { ...defaults, policy: { audience: "tenant", comments: false }, inherited: false } } });
  expect(host.querySelector("#new-artifacts [role=switch]")).not.toBeNull();
  expect(host.querySelector("#new-artifacts")!.textContent).toContain("Comments are off.");
});

it("shows a guest nothing that the server would refuse", async () => {
  const { reads } = await settings({ "/me/adopt": { body: { sites: [{ id: "a", slug: "a", title: "Draft" }] } } },
    { account: { ...member, user: { ...user, guest: true } } });
  expect(headings()).toEqual(["Appearance", "Apps and tokens"]);
  expect(reads.filter(route => /sharing|adopt/.test(route))).toEqual([]);
});

it("says what a token with extra powers may do and when it ends", async () => {
  const at = Date.UTC(2027, 0, 24, 12);
  await settings({ "/me/tokens": { body: { tokens: [{ ...token, scopes: ["sign-ins", "admin"], expiresAt: at }, { ...token, id: "plain", name: "Plain", scopes: [], expiresAt: null }] } } });
  const row = (name: string) => button("Revoke “" + name + "”").closest(".ds-row")!.textContent;
  expect(row("Preview")).toMatch(/Manage your sign-ins, Manage this server · Ends on 1\/24\/2027/);
  expect(row("Plain")).not.toMatch(/Manage|Ends/);
  expect(host.textContent).toContain("These use Reslope as you.");
});

const name = (value: string) => act(async () => {
  const input = dialog().querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("stops waiting for a token or a removal, reads the list again and frees every button", async () => {
  const { change, timeUp } = await settings();
  change({ "POST /me/tokens": "none", "/me/tokens": { body: { tokens: [token] } }, "DELETE /me/tokens/example": "none" });
  await click("New token");
  await name(token.name);
  await answer("Create");
  await timeUp();
  expect(host.querySelector("#apps [role=alert]")?.textContent).toBe("No answer from the server. The token may have been created. Revoke it if you can’t copy it.");
  expect(button("New token").disabled || button("Revoke “Preview”").disabled).toBe(false);
  await click("Revoke “Preview”");
  await answer("Revoke");
  await timeUp();
  expect(host.querySelector("#apps [role=alert]")?.textContent).toContain("No answer from the server.");
  expect(button("Revoke “Preview”").disabled).toBe(false);
});

it("keeps a new token on the screen when the list cannot be read, and hides it once revoked", async () => {
  const { change, timeUp } = await settings();
  change({ "POST /me/tokens": { body: { token: "synthetic", id: "example" } }, "/me/tokens": refused, "DELETE /me/tokens/example": { body: { ok: true } } });
  await click("New token");
  await name(token.name);
  await answer("Create");
  expect(host.textContent).toContain("Copy the token for “Preview” now. It is shown only once.");
  expect(host.textContent).toContain("synthetic");
  change({ "/me/tokens": { body: { tokens: [token] } } });
  await click("Try again");
  await click("Revoke “Preview”");
  expect(dialog().textContent).toContain("Token, created ");
  // It may be gone although the server never says so.
  change({ "DELETE /me/tokens/example": "none", "/me/tokens": { body: { tokens: [] } } });
  await answer("Revoke");
  await timeUp();
  expect(host.textContent).not.toContain("synthetic");
});

it("shows a new token once and revokes only the selected row, after a question", async () => {
  const sample = "synthetic-value-for-this-test", log = vi.spyOn(console, "log").mockImplementation(() => {});
  const { calls, change } = await settings();
  change({ "POST /me/tokens": { body: { token: sample } }, "/me/tokens": { body: { tokens: [token] } }, "DELETE /me/tokens/example": { body: { ok: true } } });
  await click("New token");
  await name(token.name);
  await answer("Create");
  expect(calls).toEqual([["POST", "/me/tokens", { name: token.name, access: "full" }]]);
  expect(host.textContent.split(sample)).toHaveLength(2);
  expect(document.activeElement?.className).toContain("token-secret");
  expect(host.textContent).toContain("Never used");
  await click("Done");
  expect(host.innerHTML.includes(sample)).toBe(false);
  await click("Revoke “Preview”");
  await answer("Cancel");
  expect(calls).toHaveLength(1);
  change({ "/me/tokens": { body: { tokens: [] } } });
  await click("Revoke “Preview”");
  await answer("Revoke");
  expect(calls.at(-1)!.slice(0, 2)).toEqual(["DELETE", "/me/tokens/example"]);
  expect(host.textContent).not.toContain("Preview");
  expect(host.innerHTML.includes(sample) || JSON.stringify(log.mock.calls).includes(sample)).toBe(false);
});

it("makes a token that can only read, says so in the list, and starts the next one with full access", async () => {
  const { calls, change } = await settings({ "/me/tokens": { body: { tokens: [{ ...token, id: "other", name: "Other" }] } } });
  expect(host.textContent).not.toContain("Read only");
  change({ "POST /me/tokens": { body: { token: "synthetic", id: "example", access: "read" } }, "/me/tokens": { body: { tokens: [{ ...token, access: "read", scopes: ["sign-ins"] }] } } });
  const option = (label: string) => document.querySelector<HTMLElement>(`[role=dialog] [role=radio][aria-label="${label}"]`)!;
  await click("New token");
  expect(option("Full access").ariaChecked).toBe("true");
  await act(async () => option("Read only").click());
  const hint = document.getElementById(document.querySelector("[role=dialog] [role=radiogroup]")!.getAttribute("aria-describedby")!);
  expect(hint?.textContent).toBe("Reads the artifacts that you can read, and changes nothing.");
  await name(token.name);
  await answer("Create");
  expect(calls).toEqual([["POST", "/me/tokens", { name: token.name, access: "read" }]]);
  expect(host.textContent).toMatch(/Token, created \S+ · Read only, Manage your sign-ins · Never used/);
  await click("Done");
  await click("New token");
  expect(option("Full access").ariaChecked).toBe("true");
});

it("removes a token with full access that a server made instead of one that only reads", async () => {
  const { calls, change } = await settings();
  change({ "POST /me/tokens": { body: { token: "synthetic", id: "example" } }, "DELETE /me/tokens/example": { body: { ok: true } } });
  await click("New token");
  await act(async () => document.querySelector<HTMLElement>('[role=dialog] [role=radio][aria-label="Read only"]')!.click());
  await name(token.name);
  await answer("Create");
  expect(calls.map(([method, path]) => [method, path])).toEqual([["POST", "/me/tokens"], ["DELETE", "/me/tokens/example"]]);
  expect(host.innerHTML).not.toContain("synthetic");
  expect(host.querySelector("#apps [role=alert]")?.textContent).toBe("Could not create the token. Try again.");
});

it("encodes the connection id for removal and explains a failure in its own words", async () => {
  const { calls } = await settings({ "/me/connections": { body: { connections: [{ ...app, id: "a/b?" }] } }, "DELETE /me/connections/a%2Fb%3F": refused });
  expect(host.textContent).toContain("Studio · studio.example.org");
  await click("Revoke “Studio”");
  await answer("Revoke");
  expect(calls.map(call => call[1])).toEqual(["/me/connections/a%2Fb%3F"]);
  expect(host.querySelector("#apps [role=alert]")?.textContent).toBe("Could not revoke “Studio”. Try again.");
});

it.each([
  ["openid artifacts:read session", "Full access"], ["artifacts:read artifacts:write session", "Full access"],
  ["openid artifacts:write", "Read and change"], ["openid artifacts:read", "Read only"], ["artifacts:write-extra", "Read only"],
])("shows a connection with %s as %s", async (scope, access) => {
  await settings({ "/me/connections": { body: { connections: [{ ...app, id: "a", clientHost: null, scope }] } } });
  expect(host.textContent).toMatch(new RegExp("App, connected \\S+ · " + access + " · "));
});
