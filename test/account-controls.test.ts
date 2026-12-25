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
  await click("Retry account check");
  expect(refreshAuth).toHaveBeenCalledOnce();
  await menu({ configured: false, account: { ...guest, oidcEnabled: false } });
  expect(host.querySelector("a,button")).toBeNull();
});

it("offers a local owner the menu without sign-out or another account", async () => {
  await menu({ configured: false, account: { ...member, oidcEnabled: false } });
  expect(host.querySelector("a,button")).toBeNull();
  await menu({ configured: false, account: { ...member, oidcEnabled: false, localOwner: true } });
  await click("Sam");
  expect(host.querySelector('a[href="/account"]')).not.toBeNull();
  expect(host.textContent).not.toMatch(/Sign out|Switch account/);
});

it("limits admin links and returns focus on Escape", async () => {
  await menu();
  await click("Sam");
  const links = () => [...host.querySelectorAll("a")].map(link => link.getAttribute("href"));
  expect(links()).toEqual(["/account"]);
  expect(host.textContent).toContain(user.email);
  await menu({ account: { ...member, isAdmin: true } });
  expect(links().at(-1)).toBe("/admin");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(document.activeElement).toBe(button("Sam"));
  expect(host.querySelector("[role=menu]")).toBeNull();
  await click("Sam");
  await act(async () => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(host.querySelector("[role=menu]")).toBeNull();
});

it.each(["Switch account", "Sign out"])("blocks both actions until %s finishes and permits retry on failure", async action => {
  let fail!: () => void;
  const delayed = new Promise<void>((_, reject) => { fail = reject; });
  const logoutAuth = vi.fn(() => delayed);
  const loginHref = vi.fn(() => "/team/login?switch_account=1");
  await menu({ loginHref, logoutAuth });
  await click("Sam");
  await click(action);
  if (action === "Switch account") expect(loginHref).toHaveBeenCalledWith(undefined, true);
  else expect(loginHref).not.toHaveBeenCalled();
  expect(button("Sign out").disabled && button("Switch account").disabled).toBe(true);
  await click(action);
  expect(logoutAuth).toHaveBeenCalledOnce();
  await act(async () => fail());
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Could not sign out");
  expect(button("Sign out").disabled || button("Switch account").disabled).toBe(false);
});

type Answer = { status?: number; body: unknown };
const workspace = { id: "studio", name: "Studio", disabledAt: null };
const defaults = { policy: { audience: "tenant", comments: true }, tenantPolicy: { audience: "tenant", comments: true }, inherited: true };
const nothing: Record<string, Answer> = {
  "/uploads/jobs": { body: { jobs: [] } }, "/me/adopt": { body: { sites: [] } }, "/tenants": { body: { tenants: [] } },
  "/me/sharing/preferences": { body: { defaultTenant: workspace } }, "/me/sharing/preferences?tenantId=studio": { body: defaults },
  "/me/connections": { body: { connections: [] } }, "/me/tokens": { body: { tokens: [] } },
};

/** Settings on a server that has only what the test names; `calls` holds what was changed. */
async function settings(answers: Record<string, Answer> = {}, { account = member as BrowserAccount, requested = null as string | null } = {}) {
  const now = { ...nothing, ...answers }, calls: [string, string, unknown][] = [], reads: string[] = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, { method = "GET", body }: RequestInit = {}) => {
    const route = url.replace("/team/api/v1", "");
    if (method === "GET") reads.push(route);
    else calls.push([method, route, body && JSON.parse(String(body))]);
    const answer = now[method === "GET" ? route : method + " " + route] ?? { status: 404, body: { error: "SQLITE_BUSY" } };
    return Response.json(answer.body, { status: answer.status });
  }));
  await show(h(ThemeProvider, null, h(ConfirmProvider, null, h(Settings, { account, requested, onClaimed: vi.fn() }))));
  return { calls, reads, change: (more: Record<string, Answer>) => { Object.assign(now, more); } };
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

it("offers the workspace pages to the person who manages one, unless Administration has them", async () => {
  const managed = { "/tenants": { body: { tenants: [{ id: "studio", role: "admin", disabledAt: null }] } } };
  await settings(managed);
  expect(host.querySelector('#workspace a[href="/team/tenants"]')).not.toBeNull();
  await settings(managed, { account: { ...member, isAdmin: true } });
  expect(host.querySelector("#workspace")).toBeNull();
});

it("shows no value and no server text when something cannot be loaded, and tries again", async () => {
  const { change } = await settings(Object.fromEntries(Object.keys(nothing).map(route => [route, refused])));
  expect(host.querySelector("select, [role=switch]")).toBeNull();
  expect(host.textContent).not.toContain("SQLITE");
  for (const text of ["who can open new artifacts", "your apps", "your tokens"]) expect(host.textContent).toContain("Could not load " + text);
  expect([...host.querySelectorAll("button")].filter(el => el.textContent === "Try again")).toHaveLength(6);
  change(nothing);
  await act(async () => { host.querySelector<HTMLButtonElement>("#new-artifacts button")!.click(); });
  expect(host.querySelector<HTMLSelectElement>("#new-artifacts select")!.value).toBe("inherit");
});

it("saves who can open new artifacts at once, and shows no old value after a failure", async () => {
  const { calls, change } = await settings();
  const choose = (value: string) => act(async () => {
    const select = host.querySelector<HTMLSelectElement>("#new-artifacts select")!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.textContent).toContain("Workspace default: ");
  change({ "PUT /me/sharing/preferences": { body: { ...defaults, policy: { audience: "private", comments: true }, inherited: false } } });
  await choose("private");
  expect(calls).toEqual([["PUT", "/me/sharing/preferences", { tenantId: "studio", policy: { audience: "private", comments: true } }]]);
  expect(host.textContent).toContain("Only you and administrators.");
  change({ "PUT /me/sharing/preferences": refused, "/me/sharing/preferences": refused });
  await choose("inherit");
  expect(calls.at(-1)).toEqual(["PUT", "/me/sharing/preferences", { tenantId: "studio", policy: null }]);
  expect(host.querySelector("#new-artifacts select")).toBeNull();
  expect(host.querySelector("#new-artifacts [role=alert]")?.textContent).toContain("Could not save this setting");
});

it("shows a new token once and revokes only the selected row, after a question", async () => {
  const sample = "synthetic-value-for-this-test", log = vi.spyOn(console, "log").mockImplementation(() => {});
  const { calls, change } = await settings();
  change({ "POST /me/tokens": { body: { token: sample } }, "/me/tokens": { body: { tokens: [token] } }, "DELETE /me/tokens/example": { body: { ok: true } } });
  await click("New token");
  await act(async () => {
    const input = dialog().querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, token.name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await answer("Create");
  expect(calls).toEqual([["POST", "/me/tokens", { name: token.name }]]);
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
  expect(host.textContent).toContain("App · " + access + " · ");
});
