// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AccountButton from "@reslope/ui/account-button";
import AccountTools from "@reslope/ui/account/tools";
import { UiProvider } from "@reslope/ui/runtime";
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
  expect(links()).toEqual(["/?scope=owned", "/account", "/me/sharing", "/notifications"]);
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

function settings(requested: string, auth: typeof guest | typeof member = member) {
  return show(h(AccountTools, { requested, auth, loginHref: "/team/login", packageJobs: {
    now: 0, jobs: [], receipts: {}, markRead: vi.fn(), retry: vi.fn(), pending: [], scope: null, loaded: true, error: "",
  } }));
}

it("never requests credentials from a signed-out account tab", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await settings("tokens", guest);
  await settings("connections", guest);
  expect(host.querySelector("h1")?.textContent).toBe("Upload tasks");
  expect(fetch).not.toHaveBeenCalled();
});

it("shows a new token once, clears it on dismissal and revokes only the selected row", async () => {
  const sample = "synthetic-value-for-this-test";
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const row = { id: "example", name: "Preview", createdAt: 1000, lastUsedAt: null };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ tokens: [] }))
    .mockResolvedValueOnce(Response.json({ token: sample }))
    .mockResolvedValueOnce(Response.json({ tokens: [row] }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ tokens: [] }));
  vi.stubGlobal("fetch", fetch);
  await settings("tokens");
  expect(host.textContent).toContain("No tokens yet");
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, row.name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Create personal token");
  expect(fetch).toHaveBeenCalledWith("/team/api/v1/me/tokens", expect.objectContaining({ method: "POST", body: JSON.stringify({ name: row.name }) }));
  expect(host.textContent.split(sample)).toHaveLength(2);
  expect(host.textContent).toContain("Never used");
  await click("Dismiss token");
  expect(host.innerHTML.includes(sample)).toBe(false);
  await click("Revoke token");
  expect(fetch).toHaveBeenCalledWith("/team/api/v1/me/tokens/example", { method: "DELETE" });
  expect(host.textContent).toContain("No tokens yet");
  expect(host.innerHTML.includes(sample) || JSON.stringify(log.mock.calls).includes(sample)).toBe(false);
});

it("distinguishes exact write scopes and encodes the connection id for removal", async () => {
  const app = { clientName: "Studio", clientHost: "studio.example.org", connectedAt: 1000, lastUsedAt: 2000 };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ connections: [
    { ...app, id: "a/b?", scope: "openid artifacts:write" }, { ...app, id: "second", scope: "artifacts:write-extra" },
  ] })).mockResolvedValueOnce(Response.json({ error: "Try later" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ connections: [] }));
  vi.stubGlobal("fetch", fetch);
  await settings("connections");
  expect(host.textContent).toContain("Studio · studio.example.org");
  expect(host.textContent).toContain("Read and change");
  expect(host.textContent).toContain("Read only");
  await click("Disconnect");
  expect(fetch).toHaveBeenCalledWith("/team/api/v1/me/connections/a%2Fb%3F", { method: "DELETE" });
  expect(host.textContent).toContain("Try later");
  expect(host.textContent).toContain("No applications are connected");
});

it.each([
  ["openid artifacts:read session", "Full access"], ["artifacts:read artifacts:write session", "Full access"],
  ["artifacts:read artifacts:write", "Read and change"], ["openid artifacts:read", "Read only"],
])("shows a connection with %s as %s", async (scope, access) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ connections: [
    { id: "a", clientName: "Reslope app", clientHost: null, scope, connectedAt: 1, lastUsedAt: null }] })));
  await settings("connections");
  expect(host.textContent).toContain(access + " · ");
});
