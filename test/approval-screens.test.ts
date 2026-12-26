/// <reference types="vite/client" />
// @vitest-environment jsdom
import { act, createElement as h, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { createArtifactClient } from "@reslope/client";
import type { BrowserAuthorization } from "@reslope/contracts/browser";
import { translatorFor } from "@reslope/contracts/i18n";
import { namePageAccount } from "@reslope/ui/page-account";
import { UiProvider } from "@reslope/ui/runtime";
import { AccountLanding } from "../apps/web/src/account-page";
import { AuthorizationPage } from "../apps/web/src/approval";
import { DeviceActivationPage } from "../apps/web/src/device-approval";
import { sha256Hex } from "../apps/web/src/sha256";
import { AccountWatch } from "../apps/web/src/shell";

const t = translatorFor("en");
const basename = "/team";
const path = (url: string) => basename + url;
const user = { displayName: null, email: "member@example.org" };
const code = "ABCD-EFGH";
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;

async function show(screen: ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(h(MemoryRouter, {
    basename, initialEntries: ["/team/account?tab=tokens#local"],
    children: h(UiProvider, { path, t, children: screen }),
  })));
}

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function login(selector: string) {
  return new URL(host.querySelector<HTMLAnchorElement>(selector)!.href);
}

it("offers the configured provider and returns both sign-ins to the mounted account tab", async () => {
  await show(h(AccountLanding, { instance: {
    displayName: "Example", signInDomains: ["example.org"], signInProvider: "google", guestSignInEnabled: true,
  } }));
  expect(host.textContent).toContain("Continue with Google");
  expect(host.textContent).toContain("your example.org account");
  const team = login("[data-sign-in=team]");
  expect(team.pathname).toBe("/team/api/auth/login");
  expect([...team.searchParams]).toEqual([["return_to", "/team/account?tab=tokens"]]);
  expect([...login("[data-sign-in=guest]").searchParams]).toEqual([...team.searchParams, ["guest", "1"]]);
});

it("preserves an authorization query exactly and omits disabled guest sign-in", async () => {
  const returnTo = "/team/oauth/authorize?state=a%2Bb&client_id=example";
  await show(h(AuthorizationPage, { basename, t, result: { kind: "login", returnTo, guestSignInEnabled: false } }));
  expect(login("[data-sign-in=team]").searchParams.get("return_to")).toBe(returnTo);
  expect(host.querySelector("[data-sign-in=guest], form")).toBeNull();
});

it("shows an invalid request as text and only links home", async () => {
  const message = "<Example> wants the answer at an address that it did not register. It received nothing.";
  await show(h(AuthorizationPage, { basename, t, result: { kind: "invalid", title: "Invalid request", message } }));
  expect(host.textContent).toContain(message);
  expect(host.querySelector("form, example")).toBeNull();
  expect(login("a").pathname).toBe("/team");
});

it.each([
  ["web", "Only allow a connection that you started yourself.", "sent back to app.example.org."],
  ["native", "Another app could claim that address", "sent back to an app on this device (app.example.org)."],
  ["loopback", "on your own computer", "sent back to app.example.org, on"],
] as const)("shows the %s warning and posts only the request and decision", async (returnKind, warning, destination) => {
  const result: BrowserAuthorization = {
    kind: "consent", clientName: "Example", clientHost: null, accountLabel: user.email,
    scopes: ["artifacts:read", "artifacts:write", "openid", "email", "constructor"],
    requestId: "pending-request", returnKind, returnHost: "app.example.org",
  };
  await show(h(AuthorizationPage, { basename, t, result }));
  for (const copy of [warning, "registered application", user.email, "revoke this in Settings", destination, "Read", "Change", "Identity", "Email", "constructor"]) {
    expect(host.textContent).toContain(copy);
  }
  const form = host.querySelector("form")!;
  expect(form.method).toBe("post");
  expect(new URL(form.action).pathname).toBe("/team/oauth/decision");
  for (const decision of ["deny", "allow"]) {
    const button = form.querySelector<HTMLButtonElement>(`button[value=${decision}]`)!;
    expect([...new FormData(form, button)]).toEqual([["request", result.requestId], ["decision", decision]]);
  }
});

const own: Extract<BrowserAuthorization, { kind: "consent" }> = {
  kind: "consent", clientName: "Reslope app", clientHost: null, accountLabel: "Hana", requestId: "pending-request",
  scopes: ["openid", "email", "artifacts:read", "artifacts:write", "session"], returnKind: "native", returnHost: "dev.reslope.app",
};

it.each([
  ["native", "phone", "another app could take over the sign-in."],
  ["loopback", "computer", "another program may be asking."],
] as const)("asks for full access on one short page (%s)", async (returnKind, device, other) => {
  await show(h(AuthorizationPage, { basename, t, result: { ...own, returnKind } }));
  expect(host.querySelector("header")!.textContent).toBe(`Approve Reslope on this ${device}?` +
    "The app gets full access to your account: it can read, publish and comment as you. You are signed in as Hana. You can revoke this in Settings.");
  expect(host.querySelector(".ds-banner[data-tone=warning]")!.textContent)
    .toBe(`Allow only if you started signing in from the Reslope app yourself just now. Otherwise deny: ${other}`);
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map(button => [button.textContent, button.type, button.dataset.variant])).toEqual([
    ["Allow", "submit", "primary"], ["Deny", "submit", "secondary"], ["Switch account", "button", "ghost"],
  ]);
  expect(host.querySelector(".ds-banner")!.compareDocumentPosition(buttons[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(host.contains(document.activeElement)).toBe(false);
  const form = host.querySelector("form")!;
  expect([form.method, new URL(form.action).pathname]).toEqual(["post", "/team/oauth/decision"]);
  for (const [i, decision] of ["allow", "deny"].entries()) {
    expect([...new FormData(form, buttons[i])]).toEqual([["request", own.requestId], ["decision", decision]]);
  }
});

it("shows the email address of the account once, and only when the server sends one that is not its name", async () => {
  for (const [scopes, accountEmail, times] of [[own.scopes, "hana@example.org", 1], [["email"], "hana@example.org", 1], [own.scopes, undefined, 0], [["email"], null, 0]] as const) {
    const answer = { ...own, scopes: [...scopes], accountEmail };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(answer)));
    const result = await createArtifactClient({ baseUrl: "https://reslope.example.org/" }).oauthAuthorization(new URLSearchParams());
    await show(h(AuthorizationPage, { basename, t, result: result as typeof own }));
    expect(host.textContent.split("hana@example.org")).toHaveLength(times + 1);
    expect(host.textContent).toContain("as Hana. You can revoke this in Settings.");
    await act(async () => root.unmount());
  }
  await show(h(AuthorizationPage, { basename, t, result: { ...own, accountLabel: user.email, accountEmail: user.email } }));
  expect(host.textContent.split(user.email)).toHaveLength(2);
});

it("keeps the list of permissions for another app that uses the same name", async () => {
  await show(h(AuthorizationPage, { basename, t, result: { ...own, scopes: ["artifacts:read"] } }));
  expect(host.querySelector("h1")!.textContent).toBe("Allow Reslope app to use your artifacts?");
  expect(host.querySelector("[aria-label='Requested permissions']")).not.toBeNull();
  expect(host.textContent).not.toMatch(/Approve Reslope|Switch account/);
});

it("signs out before another account signs in, and says when that failed", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  const assign = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("location", { pathname: "/team/oauth/authorize", search: "?state=a", hash: "", assign });
  await show(h(AuthorizationPage, { basename, t, result: own }));
  await act(async () => host.querySelector<HTMLButtonElement>("button[type=button]")!.click());
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/team/api/v1/auth/logout", expect.objectContaining({ method: "POST" }));
  expect(host.querySelector("[role=alert]")!.textContent).toBe("Could not sign out. Try again.");
  expect(assign).not.toHaveBeenCalled();
});

it("keeps the encoded device code across login without offering approval before sign-in", async () => {
  await show(h(DeviceActivationPage, { basename, t, initialCode: "A+B &", identity: { oidcEnabled: true, user: null } }));
  expect(login("a").searchParams.get("return_to")).toBe("/team/activate?code=A%2BB+%26");
  expect(host.querySelector("form")).toBeNull();
});

it("says who the program acts as, what it may do and how to stop it, with one button", async () => {
  await show(h(DeviceActivationPage, { basename, t, initialCode: code, identity: { oidcEnabled: true, user } }));
  expect(host.querySelector("header")!.textContent).toBe("Allow this program to publish as you?It can read, publish, change and delete artifacts as member@example.org " +
    "until you revoke it in Settings.");
  expect(host.querySelector(".ds-banner")!.textContent).toBe("Only allow a code from a program you started yourself, never one somebody sent you.");
  expect([...host.querySelectorAll("a, button")].map(control => control.textContent.trim())).toEqual(["Allow"]);
});

it.each([
  ["another account", "ben", 1], ["nobody", null, 1], ["the same account", "ada", 0],
])("notices %s even when the first check failed", async (_, id, reloads) => {
  const reload = vi.fn();
  sessionStorage.clear();
  vi.stubGlobal("location", { origin: "https://reslope.example.org", reload });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: id && { id }, isAdmin: false, oidcEnabled: true })).mockRejectedValueOnce(new TypeError("Failed to fetch")));
  await show(h(AccountWatch, { signInEnabled: true, madeFor: sha256Hex("ada") }));
  expect(reload).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await act(async () => { await new Promise(resolve => setTimeout(resolve)); });
  expect(reload).toHaveBeenCalledTimes(reloads);
});

it("offers no approval when sign-in is unavailable", async () => {
  await show(h(DeviceActivationPage, { basename, t, initialCode: code, identity: { oidcEnabled: false, user } }));
  expect(host.querySelector("form, [data-sign-in]")).toBeNull();
  expect(login("a").pathname).toBe("/team");
});

it("rejects blank device codes", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  await show(h(DeviceActivationPage, { basename, t, initialCode: "   ", identity: { oidcEnabled: true, user } }));
  expect(host.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(true);
  await act(async () => host.querySelector("form")!.requestSubmit());
  expect(send).not.toHaveBeenCalled();
});

const allowing = { name: "reslope on <b>mac</b>", scopes: ["workspaces"], expiresAt: Date.UTC(2027, 0, 24, 12) };
const press = () => act(async () => host.querySelector("form")!.requestSubmit());
async function answering(...answers: [number, object][]) {
  const send = vi.fn<typeof fetch>();
  for (const [status, body] of answers) send.mockResolvedValueOnce(Response.json(body, { status }));
  vi.stubGlobal("fetch", send);
  await show(h(DeviceActivationPage, { basename, t, initialCode: code, identity: { oidcEnabled: true, user } }));
  await press();
  return () => send.mock.calls.map(([, init]) => JSON.parse(String(init!.body)));
}

it("shows the name, only the powers asked for and the end before it allows them", async () => {
  const sent = await answering([409, { code: "confirm_scopes", ...allowing }], [200, { ok: true }]);
  for (const copy of ['It calls itself "reslope on <b>mac</b>".', "Manage your workspaces", "started yourself just now", "Access ends on January 24, 2027", "revoke it in Settings", user.email]) expect(host.textContent).toContain(copy);
  for (const copy of ["Manage your sign-ins", "Manage this server"]) expect(host.textContent).not.toContain(copy);
  expect(sent()).toEqual([{ user_code: code }]);
  await press();
  expect(sent()[1]).toEqual({ user_code: code, scopes: ["workspaces"] });
  expect(host.querySelector("[role=status]")?.textContent).toBe("Allowed");
});

it("goes back without allowing anything", async () => {
  const sent = await answering([409, { code: "confirm_scopes", ...allowing, name: null }]);
  expect(host.textContent).not.toContain("calls itself");
  await act(async () => host.querySelector<HTMLButtonElement>("form button:not([type=submit])")!.click());
  expect(host.querySelector<HTMLInputElement>("input[name=user_code]")!.value).toBe(code);
  expect(sent()).toHaveLength(1);
});

it.each([
  [403, { code: "role_required", scope: "admin" }, "more than your account can do"],
  [409, { code: "confirm_scopes", ...allowing, scopes: ["workspaces", "everything"] }, "Could not allow the program"],
])("offers no approval after %i %j", async (status, body, message) => {
  await answering([status, body]);
  expect(host.querySelector("[role=alert]")?.textContent).toContain(message);
  expect(host.querySelector("input[name=user_code]")).not.toBeNull();
});

it("waits for explicit approval, refuses redirects and never displays the response body", async () => {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  const send = vi.fn().mockReturnValueOnce(promise)
    .mockResolvedValueOnce(Response.json({ ok: false }))
    .mockResolvedValueOnce(Response.json({ ok: true, token: "synthetic-only" }));
  vi.stubGlobal("fetch", send);
  namePageAccount("ada");
  await show(h(DeviceActivationPage, { basename, t, initialCode: code, identity: { oidcEnabled: true, user } }));
  expect(host.textContent).toContain(user.email);
  expect(send).not.toHaveBeenCalled();
  const submit = () => act(async () => host.querySelector("form")!.requestSubmit());
  await submit();
  await submit();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("/team/api/v1/device/approve", {
    method: "POST", redirect: "error", credentials: "same-origin",
    headers: new Headers({ "content-type": "application/json", "reslope-account": "ada" }), body: JSON.stringify({ user_code: code }),
  });
  await act(async () => resolve(Response.json({ ok: true }, { status: 404 })));
  expect(host.querySelector("[role=alert]")?.textContent).toContain("wrong, expired or already used");
  await submit();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Could not allow the program");
  await submit();
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector("[role=status]")?.textContent).toBe("Allowed");
  expect(host.innerHTML).not.toContain("synthetic-only");
  expect(login("a").pathname + login("a").search).toBe("/team/account?tab=tokens");
});
