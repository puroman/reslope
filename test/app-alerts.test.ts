import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usedCapabilities, validateCapabilityDeclaration } from "@reslope/contracts/capabilities";
import type { AppAlert } from "@reslope/contracts/artifact-data-runtime";
import { alertStore, watchAlerts } from "../apps/web/src/app-alerts";

const start = Date.UTC(2027, 0, 1);
const schedule = (id: string, delay = 1000, kind: AppAlert["kind"] = "timer") =>
  ({ action: "schedule", id, kind, at: start + delay } as const);
const signal = new AbortController().signal;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const store = () => alertStore("/", "person", "app");
const stops: (() => void)[] = [];
const session = () => {
  const alerts = store();
  const call = (input: Parameters<typeof alerts.call>[1]) => alerts.call("v1", input, signal);
  const check = vi.fn(async (_version: string) => true);
  const deliver = vi.fn(async (_kind: string) => true);
  stops.push(watchAlerts(alerts, check, deliver));
  return { alerts, call, check, deliver };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
  });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("navigator", {});
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("only recognizes an explicit declaration and keeps consent separate by mount, account, app and category", async () => {
  expect(validateCapabilityDeclaration({ alerts: true }).warnings).toEqual([]);
  expect(usedCapabilities({ alerts: true })).toEqual(["alerts"]);
  expect(usedCapabilities({ alerts: {} })).toEqual([]);
  const { alerts, call } = session();
  expect(await call(schedule("a"))).toBe(false);
  await alerts.allow("timer", true);
  expect(await call({ action: "status" })).toEqual({ timer: true, group: false, reminder: false, background: false });
  for (const other of [alertStore("/x", "person", "app"), alertStore("/", "other", "app"), alertStore("/", "person", "other")]) {
    expect(other.read().settings.timer).toBe(false);
  }
  expect(await call(schedule("a", 1000, "group"))).toBe(false);
  expect(await call(schedule("a"))).toBe(true);
  expect(store().read().pending).toHaveLength(1);
  await alerts.allow("timer", false);
  expect(store().read().pending).toHaveLength(0);
});

it("keeps the choices it knows from a saved state with another kind, and never turns one on for it", async () => {
  const { alerts } = session();
  await alerts.allow("group", true);
  const key = "reslope:app-alerts" + JSON.stringify(["/", "person", "app"]), saved = JSON.parse(localStorage.getItem(key)!);
  delete saved.settings.timer;
  saved.settings.other = true;
  saved.pending = [{ version: "v1", id: "a", kind: "other", at: start + 1000 }, { version: "v1", id: "b", kind: "group", at: start + 2000 }];
  localStorage.setItem(key, JSON.stringify(saved));
  expect(store().read()).toMatchObject({ settings: { timer: false, group: true, reminder: false, background: false }, pending: [{ id: "b" }] });
  expect(store().read().settings).not.toHaveProperty("other");
});

it("replaces by id, cancels and claims each deadline once across readers", async () => {
  const { alerts, call, deliver } = session();
  const other = session();
  await alerts.allow("timer", true);
  await call(schedule("a"));
  await call(schedule("a", 3000));
  await call(schedule("b"));
  await call({ action: "cancel", id: "b" });
  await tick(1500);
  expect(deliver).not.toHaveBeenCalled();
  expect(other.deliver).not.toHaveBeenCalled();
  await tick(1500);
  expect([...deliver.mock.calls, ...other.deliver.mock.calls]).toEqual([["timer"]]);
  expect(store().read().pending).toHaveLength(0);
});

it("rechecks access to the scheduling version and honors revocation during that check", async () => {
  const { alerts, call, check, deliver } = session();
  await alerts.allow("group", true);
  await call(schedule("a", 1000, "group"));
  check.mockImplementationOnce(async () => { await alerts.allow("group", false); return true; });
  await tick(1000);
  expect(check).toHaveBeenCalledWith("v1");
  expect(deliver).not.toHaveBeenCalled();
  await alerts.allow("group", true);
  await call(schedule("a", 2000, "group"));
  check.mockResolvedValue(false);
  await tick(1000);
  expect(deliver).not.toHaveBeenCalled();
  expect(alerts.read().pending).toHaveLength(0);
});

it("bounds pending requests, delivery frequency, stale timers and future dates", async () => {
  const { alerts, call, deliver } = session();
  await alerts.allow("timer", true);
  expect(await call(schedule("old", -10000))).toBe(false);
  expect(await call(schedule("future", 8 * 86400000))).toBe(false);
  for (let i = 0; i < 16; i++) expect(await call(schedule(String(i), i * 100 + 1000))).toBe(true);
  expect(await call(schedule("extra"))).toBe(false);
  expect(await call(schedule("0", 1100))).toBe(true);
  await tick(5000);
  expect(deliver).toHaveBeenCalledOnce();
  expect(alerts.read().pending).toHaveLength(0);
});

it("keeps an overdue timer for the foreground if system alerts are unavailable", async () => {
  const { alerts, call, deliver } = session();
  Object.assign(document, { hidden: true });
  await alerts.allow("timer", true);
  await call(schedule("a"));
  await tick(3000);
  expect(deliver).not.toHaveBeenCalled();
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  expect(deliver).toHaveBeenCalledWith("timer");
});

it("retains a foreground fallback when notification delivery fails after permission was granted", async () => {
  vi.stubGlobal("Notification", { permission: "granted" });
  Object.assign(document, { hidden: true });
  const { alerts, call, deliver } = session();
  await alerts.allow("timer", true);
  await alerts.allow("background", true);
  deliver.mockResolvedValueOnce(false);
  await call(schedule("a"));
  await tick(1000);
  expect(deliver).toHaveBeenCalledOnce();
  expect(alerts.read().settings.background).toBe(false);
  expect(alerts.read().pending).toHaveLength(1);
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(alerts.read().pending).toHaveLength(0);
});

it("retries a temporary check failure and skips a timer that expired during suspension", async () => {
  const { alerts, call, check, deliver } = session();
  await alerts.allow("timer", true);
  check.mockRejectedValueOnce(new Error("offline"));
  await call(schedule("a"));
  await tick(1000);
  expect(deliver).not.toHaveBeenCalled();
  await tick(30001);
  expect(deliver).toHaveBeenCalledOnce();
  Object.assign(document, { hidden: true });
  await call(schedule("b", 40000));
  await tick(400000);
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  expect(deliver).toHaveBeenCalledOnce();
  expect(alerts.read().pending).toHaveLength(0);
});
