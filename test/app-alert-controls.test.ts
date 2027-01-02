// @vitest-environment jsdom
import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ToastRegion } from "@reslope/ui/design";
import { AppAlertControls, AppAlertDelivery } from "../apps/web/src/app-alert-controls";
import { alertStore } from "../apps/web/src/app-alerts";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("changes only the chosen type, offers pending cancellation and asks for system permission only on its own click", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("isSecureContext", true);
  const requestPermission = vi.fn(async () => "denied");
  vi.stubGlobal("Notification", { permission: "default", requestPermission });
  const root = createRoot(document.createElement("div"));
  const store = alertStore("/", "user", "app");
  try {
    await act(async () => root.render(createElement(AppAlertControls, {
      store, title: "My activity", finalFocus: createRef<HTMLElement>(), close: vi.fn(),
    })));
    const inputs = [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    expect(inputs.map(input => input.checked)).toEqual([false, false, false, false]);
    await act(async () => inputs[0].click());
    expect(store.read().settings).toEqual({ timer: true, group: false, reminder: false, background: false });
    await act(async () => {
      await store.call("v1", { action: "schedule", id: "opaque", kind: "timer", at: Date.now() + 60000 }, new AbortController().signal);
    });
    expect(document.body.textContent).toContain("Scheduled alerts");
    expect(document.body.textContent).not.toContain("opaque");
    await act(async () => [...document.querySelectorAll("button")].find(button => button.textContent === "Cancel")!.click());
    expect(store.read().pending).toHaveLength(0);
    expect(requestPermission).not.toHaveBeenCalled();
    await act(async () => inputs[3].click());
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(store.read().settings.background).toBe(false);
    expect(document.body.textContent).toContain("You can still see alerts in the app.");
    await act(async () => inputs[0].click());
    expect(store.read().settings.timer).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("delivers a persisted reminder inside the reader without system permission after a fresh server grant", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("Notification", undefined);
  vi.stubGlobal("fetch", vi.fn(async () =>
    Response.json({ alerts: "granted" }, { headers: { "reslope-account": "user" } })));
  const store = alertStore("/", "user", "app");
  await store.allow("reminder", true);
  await store.call("v1", { action: "schedule", id: "today", kind: "reminder", at: Date.now() }, new AbortController().signal);
  const root = createRoot(document.createElement("div"));
  try {
    const reader = createElement(AppAlertDelivery, { artifact: {
      slug: "example", title: "Example", uses: ["alerts"], version: { id: "v1" }, kind: "single", description: null,
      discussion: { siteId: "app", userId: "user", filePath: "index.html", packagePaths: false, oidcEnabled: true },
    } });
    await act(async () => root.render(createElement(ToastRegion, { children: reader })));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(document.body.textContent).toContain("App reminder");
    expect(store.read().pending).toHaveLength(0);
  } finally { await act(async () => root.unmount()); }
});
