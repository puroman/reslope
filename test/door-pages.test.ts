/// <reference types="vite/client" />
// @vitest-environment jsdom
import { act, createElement as h, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { CollectionReader } from "@reslope/contracts/browser";
import { translatorFor } from "@reslope/contracts/i18n";
import { switchAccount } from "@reslope/ui/account/switch-account";
import { UiProvider } from "@reslope/ui/runtime";
import { AdministrationPage } from "../apps/web/src/administration-page";
import { ReaderRecoveryPage, SharePage } from "../apps/web/src/browser-pages";
import { Collection } from "../apps/web/src/collection";

vi.mock("@reslope/ui/account/switch-account", () => ({ switchAccount: vi.fn() }));

const t = translatorFor("en"), basename = "/team";
const user = { id: "u1", displayName: "Hana", email: "hana@example.org" };
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;

async function show(screen: ReactElement, address = "/team/c/token") {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  document.body.append(host);
  root = createRoot(host);
  const element = h(UiProvider, { path: (url: string) => basename + url, t, children: screen });
  await act(async () => root.render(h(RouterProvider, { router: createMemoryRouter([{ path: "*", element }], { basename, initialEntries: [address] }) })));
}
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const title = () => host.querySelector("h1")!.textContent;
const ways = () => [...host.querySelectorAll("a, button")].map(control => control.textContent.trim());
const denied = (identity: { oidcEnabled: boolean; user: typeof user | null }) =>
  h(ReaderRecoveryPage, { basename, t, page: { page: "reader-denied", identity } as never });

it("names the account that may not open an artifact, with two ways on", async () => {
  await show(denied({ oidcEnabled: true, user }));
  expect(title()).toBe("Access denied");
  expect(host.textContent).toContain("You are signed in as hana@example.org.");
  expect(ways()).toEqual(["Switch account", "Back to home"]);
  // The desktop app has its own way there, without signing out.
  await act(async () => host.querySelector("button")!.click());
  expect(switchAccount).toHaveBeenCalledOnce();
});

it("asks a visitor to sign in like a link does, and says no more about the artifact", async () => {
  await show(denied({ oidcEnabled: true, user: null }));
  const seen = host.textContent;
  await act(async () => root.unmount());
  await show(h(SharePage, { basename, t, page: { page: "share", token: "x", share: { kind: "login" }, instance: { signInEnabled: true } } as never }));
  expect(seen).toBe("Sign in to viewSign in with your account to open this artifact.Sign in");
  expect(host.textContent).toBe(seen);
});

it("comes back from signing in to the comment that the link points to", async () => {
  const address = "/v/x?version=v2&thread=t%2F1&lang=de";
  vi.stubGlobal("location", { hash: "#costs" });
  await show(h(SharePage, { basename, t, page: { page: "share", token: "x", version: "v2", share: { kind: "login" }, instance: { signInEnabled: true } } as never }), "/team" + address);
  expect(new URL(host.querySelector("a")!.href).searchParams.get("return_to")).toBe(address + "#costs");
});

it("only leads home where nobody can sign in", async () => {
  await show(denied({ oidcEnabled: false, user: null }));
  expect(title()).toBe("Access denied");
  expect(ways()).toEqual(["Back to home"]);
});

async function folder(answer: CollectionReader, signedIn = true, broken = false) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => Response.json(String(input instanceof Request ? input.url : input).includes("/collections/")
    ? answer : broken ? { error: "Try again later" } : { user: signedIn ? user : null, isAdmin: false, oidcEnabled: true }, { status: broken && !String(input instanceof Request ? input.url : input).includes("/collections/") ? 500 : 200 })));
  await show(h(Collection, { token: "token", basename, t, instance: { displayName: "Team", signInEnabled: true } }));
  await vi.waitFor(async () => { await act(async () => {}); expect(title()).not.toBe("…"); });
}

it("shows a shared folder with its name, who shared it once and the cards of the library", async () => {
  const item = { folderId: null, tenantName: "Tidewater Studio", updatedAt: Date.now(), comments: true };
  await folder({ state: "ready", name: "Client work", owner: "Alex Morgan", folders: [], items: [{ ...item, slug: "one", title: "One" }, { ...item, slug: "two", title: "Two" }] });
  expect(title()).toBe("Client work");
  expect(host.textContent.match(/Alex Morgan/g)).toHaveLength(1);
  expect(host.textContent).not.toMatch(/Can comment|Tidewater|accessible|Only documents/);
  expect(host.querySelectorAll(".lib-card")).toHaveLength(2);
  expect(host.querySelector(".app-toolbar, [role=tab]")).toBeNull();
  const picture = host.querySelector(".lib-card img")!;
  expect(picture.getAttribute("src")).toBe(`/team/api/thumbnails/one?v=${item.updatedAt}&exact=1`);
  await act(async () => { picture.dispatchEvent(new Event("error")); });
  expect(host.querySelectorAll(".lib-card img")).toHaveLength(1);
  expect(host.querySelector(".lib-card iframe")).toBeNull();
  expect(host.querySelector(".lib-card a")!.getAttribute("href")).toBe("/team/s/one?collection=token");
});

it.each([
  ["login", false, "Sign in to view", ["Sign in"]],
  ["empty", true, "Nothing here that you can open", ["Switch account", "Back to home"]],
  ["unavailable", true, "This link no longer works", ["Back to home"]],
] as const)("shows one card in place of a folder that is %s", async (state, signedIn, heading, buttons) => {
  await folder({ state, items: [] }, signedIn);
  expect(title()).toBe(heading);
  expect(ways()).toEqual(buttons);
  expect(host.querySelector("header input, .app-head")).toBeNull();
});

it("does not ask somebody who is signed in to sign in when their account cannot be read", async () => {
  await folder({ state: "empty", items: [] }, true, true);
  expect(title()).toBe("Nothing here that you can open");
  expect(ways()).toEqual(["Back to home"]);
});

it("sends everybody from the old administration pages to the command line", async () => {
  await show(h(AdministrationPage));
  expect(title()).toBe("Administration is in the command line");
  expect(host.querySelector("code")!.textContent).toBe("reslope login --allow admin");
  expect(ways()).toEqual(["Copy", "Back to the library", "Read the guide"]);
  expect(host.querySelector<HTMLAnchorElement>("a[target=_blank]")!.getAttribute("href")).toMatch(/\/docs\/CLI-ADMIN\.md$/);
});

it("requests only a ready image for the shared version and uses a cover while there is none", async () => {
  const item = { folderId: null, tenantName: null, updatedAt: 100, comments: false, kind: "single" as const };
  await folder({ state: "ready", name: "Studies", items: [
    { ...item, slug: "first", title: "One", thumbnailVersion: null },
    { ...item, slug: "second", title: "Two", thumbnailVersion: "ready.p2" },
  ] });
  expect(host.querySelectorAll(".lib-card img")).toHaveLength(1);
  expect(host.querySelector(".lib-card img")?.getAttribute("src")).toBe("/team/api/thumbnails/second?v=ready.p2&exact=1");
  expect(host.querySelector(".lib-card iframe")).toBeNull();
});
