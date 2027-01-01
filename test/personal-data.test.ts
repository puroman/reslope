// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PersonalData } from "../apps/web/src/personal-data";

afterEach(() => { document.body.innerHTML = ""; vi.unstubAllGlobals(); });

it("shows the exact summary, asks before sharing and keeps an unconfirmed withdrawal visible", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const path = "data/users/me/private/activities/run";
  const preview = { path: "scores/me/activities/run", data: { sport: "Running", minutes: 20 } };
  const calls: object[] = [];
  let shared = false;
  const request: typeof fetch = async (url, init) => {
    expect(url).toBe("/api/v1/artifacts/club/data/personal?version_id=one");
    expect(new Headers(init?.headers).get("reslope-account")).toBe("me");
    const input = JSON.parse(String(init?.body));
    calls.push(input);
    if (input.action === "withdraw") throw new Error("Connection lost");
    if (input.action === "share") { shared = true; return Response.json({ ok: true }); }
    return Response.json({ writable: true, records: [{ path, preview, review: "reviewed", shared: shared ? preview : null }] });
  };
  async function settle() {
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  async function click(label: string) {
    const button = [...document.querySelectorAll("button")].find(node => node.textContent === label);
    expect(button, label).toBeDefined();
    await act(async () => { button!.click(); });
    await settle();
  }
  try {
    await act(() => root.render(createElement(PersonalData, {
      slug: "club", versionId: "one", account: "me", request, close: vi.fn(), finalFocus: { current: null },
    })));
    await settle();
    expect(document.body.textContent).toContain(preview.path);
    expect(document.body.textContent).toContain('"minutes": 20');
    await click("Share summary");
    expect(calls).toEqual([{ action: "review" }]);
    await click("Share");
    expect(calls[1]).toEqual({ action: "share", path, review: "reviewed" });
    await click("Withdraw summary");
    await click("Withdraw");
    expect(document.body.textContent).toContain("Shared summary");
    expect(document.body.textContent).toContain("may still be visible");
  } finally { await act(() => root.unmount()); }
});
