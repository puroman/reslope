import { expect, mock, test } from "bun:test";

const key = "0123456789abcdef".repeat(2);
const register = mock(async () => true);
const remove = mock(async () => true);
let loaded = false, widget = false, pending: string | null = null, wake: (() => void) | undefined;
const native = {
  register, remove, hideNames: async (keys: string[]) => keys.length === 1 && keys[0] === key, widgetAvailable: () => widget, available: () => true,
  consume() { const value = pending; pending = null; return value; },
  addListener(name: string, callback: () => void) {
    expect(name).toBe("onAppleShortcut");
    wake = callback;
    return { remove() { wake = undefined; } };
  },
};
mock.module("expo", () => ({ requireOptionalNativeModule: (name: string) => loaded && name === "AppleShortcuts" ? native : null }));
const api = await import("../index.ts");

test("missing and action-only builds do not advertise the widget", async () => {
  loaded = false;
  expect(api.appleShortcutsAvailable()).toBe(false);
  expect(api.appleWidgetAvailable()).toBe(false);
  expect(await api.registerAppleShortcut({ key })).toBe(false);
  expect(api.consumeAppleShortcut()).toBeNull();
  api.onAppleShortcut(() => {})();
  loaded = true;
  expect(api.appleShortcutsAvailable()).toBe(true);
  expect(api.appleWidgetAvailable()).toBe(false);
  widget = true;
  expect(api.appleWidgetAvailable()).toBe(true);
});

test("only explicit presentation fields cross the bridge", async () => {
  loaded = true;
  const input = { key, server: "https://example.invalid", account: "private", slug: "secret" };
  expect(await api.registerAppleShortcut(input)).toBe(true);
  expect(register).toHaveBeenLastCalledWith(key, null, null);
  expect(await api.registerAppleShortcut({ key, title: "Δ • 12", icon: "blue" })).toBe(true);
  expect(register).toHaveBeenLastCalledWith(key, "Δ • 12", "blue");
  for (const bad of ["", key.toUpperCase(), key + "\n", key + "/a", "a".repeat(31)]) {
    expect(await api.registerAppleShortcut({ key: bad })).toBe(false);
    expect(await api.removeAppleShortcut(bad)).toBe(false);
    pending = bad;
    expect(api.consumeAppleShortcut()).toBeNull();
  }
  expect(register).toHaveBeenCalledTimes(2);
  expect(remove).not.toHaveBeenCalled();
  expect(await api.removeAppleShortcut(key)).toBe(true);
  expect(remove).toHaveBeenCalledWith(key);
});

test("logout sends only opaque choice IDs to the native store", async () => {
  loaded = true;
  expect(await api.hideAppleShortcutNames([key])).toBe(true);
  expect(await api.hideAppleShortcutNames(["../private"])).toBe(false);
  expect(await api.hideAppleShortcutNames([])).toBe(false);
});

test("a cold launch waits, a warm launch wakes and each is consumed once", () => {
  loaded = true;
  pending = key;
  const seen: (string | null)[] = [];
  const drain = () => seen.push(api.consumeAppleShortcut());
  const stop = api.onAppleShortcut(drain);
  drain();
  drain();
  pending = "b".repeat(32);
  wake!();
  stop();
  expect(wake).toBeUndefined();
  expect(seen).toEqual([key, null, "b".repeat(32)]);
});
