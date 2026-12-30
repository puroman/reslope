// @vitest-environment jsdom
import { act, createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { translatorFor } from "@reslope/contracts/i18n";
import { UiProvider } from "@reslope/ui/runtime";
import { CoverPreference, useIllustratedCovers } from "@reslope/ui/feed/cover-preference";
import { CoverSetting } from "../packages/ui/account/settings";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
function Card() {
  return h("output", null, String(useIllustratedCovers()));
}
function show(viewer: string, illustratedCovers?: boolean, base = "/team") {
  return act(async () => root.render(h(UiProvider, { t: translatorFor("en"), path: url => base + url,
    children: h(CoverPreference, { viewer, instance: { displayName: "Team", illustratedCovers },
      children: h(Fragment, null, h(CoverSetting), h(Card), h(Card)) }) })));
}

afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("shares one choice across cards, isolates accounts and mounts and preserves the choice under policy", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  root = createRoot(host);
  const toggle = () => host.querySelector<HTMLInputElement>('[role="switch"]')!;
  const check = (on: boolean) => {
    expect(toggle().checked).toBe(on);
    expect([...host.querySelectorAll("output")].map(node => node.textContent)).toEqual([String(on), String(on)]);
  };
  await show("alex");
  check(true);
  expect(toggle().labels?.[0]?.textContent).toBe("Illustrated covers");
  await act(async () => toggle().click());
  check(false);
  await show("sam", true);
  check(true);
  await show("alex", true, "/other");
  check(true);
  await act(async () => root.unmount());
  root = createRoot(host);
  await show("alex", true);
  check(false);
  await show("alex", false);
  check(false);
  expect(toggle().disabled).toBe(true);
  expect(host.textContent).toContain("administrator");
  await show("alex", true);
  check(false);
  await act(async () => toggle().click());
  check(true);
  await show("alex", false);
  check(false);
  await show("alex", true);
  check(true);
  expect(fetch).not.toHaveBeenCalled();
});
