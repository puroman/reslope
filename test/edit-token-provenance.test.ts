import { afterEach, expect, it, vi } from "vitest";
import { editTokenKey, rememberEditToken, rememberSharedToken } from "@reslope/ui/editor/edit-token";

afterEach(() => vi.unstubAllGlobals());

it("keeps received edit links separate from credentials created in this browser", () => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
  vi.stubGlobal("window", new EventTarget());
  rememberSharedToken("theirs", "received");
  expect(entries.has(editTokenKey("theirs"))).toBe(false);
  expect(entries.get("sites:sharedToken:theirs")).toBe("received");

  rememberEditToken("mine", "original");
  rememberSharedToken("mine", "received");
  expect(entries.get(editTokenKey("mine"))).toBe("original");
  expect(entries.has("sites:sharedToken:mine")).toBe(false);
});
