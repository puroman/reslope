import { afterEach, expect, it, vi } from "vitest";
import { readLocal, subscribeStore, writeLocal } from "@reslope/ui/local-store";
import { sourceLink, editHeaders, removed } from "../packages/ui/shell/core/links";
import { age } from "../packages/ui/shell/core/format";
import { translatorFor } from "@reslope/contracts/i18n";

afterEach(() => vi.unstubAllGlobals());

it("preserves encoded share references and the version selected for a copy", () => {
  expect(sourceLink("/v/red%2Fblue?version=first%2Bcopy&version=second")).toEqual({ share: "red/blue", version: "first+copy" });
  expect(sourceLink("/s/note?version=")).toEqual({ share: undefined, version: "" });
  expect(sourceLink("/s/note?share=ignored")).toEqual({ share: undefined, version: undefined });
  expect(() => sourceLink("/v/%")).toThrow(URIError);
  expect(editHeaders("")).toEqual({});
  expect(editHeaders("example")).toEqual({ "x-edit-token": "example" });
});

it("accepts an already missing site when deleting and keeps permission failures visible", () => {
  expect(removed(false, 404)).toBe(true);
  expect(removed(false, 403)).toBe(false);
  expect(removed(true, 204)).toBe(true);
});

it("notifies the current tab even if storage fails and stops listening on cleanup", () => {
  const events = new EventTarget();
  const fail = () => { throw new Error("blocked"); };
  vi.stubGlobal("window", events);
  vi.stubGlobal("localStorage", { getItem: fail, setItem: fail, removeItem: fail });
  const changed = vi.fn();
  const unsubscribe = subscribeStore(changed);
  expect(writeLocal("color", "green")).toBe(false);
  expect(writeLocal("color", null)).toBe(false);
  expect(readLocal("color")).toBeNull();
  events.dispatchEvent(new Event("storage"));
  unsubscribe();
  events.dispatchEvent(new Event("reslope:store"));
  events.dispatchEvent(new Event("storage"));
  expect(changed).toHaveBeenCalledTimes(3);
});

it("rounds each elapsed time unit before choosing the next one", () => {
  const label = (seconds: number) => age(0, seconds * 1000, "en", translatorFor("en"));
  expect(label(59.49)).toBe("Just now");
  expect(label(59.5)).toBe("1 minute ago");
  expect(label(3569.5)).toBe("1 hour ago");
  expect(label(23.5 * 3600)).toBe("1 day ago");
});
