import { expect, it } from "vitest";
import { filterIn } from "../apps/web/src/filters";
import { changed, placeOf } from "../apps/web/src/library-place";

const at = (search: string) => new URLSearchParams(search);

it("names the part of the library behind an address", () => {
  for (const [search, place] of [["", "owned"], ["sort=title&page=2", "owned"], ["folder=all&kind=all", "owned"], ["tab=collab", "collab"], ["scope=feed", "feed"],
    ["q=plan", "feed"], ["tag=type:report", "feed"], ["folder=work", "feed"], ["kind=single", "feed"], ["scope=owned&q=plan", "owned"]])
    expect([search, placeOf(at(search!))]).toEqual([search, place]);
});

it("keeps the part that is open when a filter changes, in the shortest address", () => {
  for (const [search, patch, next] of [
    ["", { tag: "a" }, "scope=owned&tag=a"], ["scope=owned&tag=a", { tag: [] }, ""], ["tag=a", { tag: [] }, "scope=feed"], ["tag=a", { tag: ["a", "b"] }, "tag=a&tag=b"],
    ["", { scope: "feed" }, "scope=feed"], ["scope=feed&page=2", { scope: "owned" }, ""], ["", { sort: "title" }, "sort=title"], ["q=plan", { scope: "owned" }, "q=plan&scope=owned"],
    ["scope=owned&q=plan", { scope: "" }, "q=plan"], ["folder=work", { scope: "collab" }, "folder=work&scope=collab"], ["folder=work&scope=collab", { scope: "feed" }, "folder=work"],
    ["scope=feed", { scope: "" }, ""], ["tab=collab", { tag: "a" }, "scope=collab&tag=a"],
  ] as [string, Record<string, string | string[]>, string][]) expect([search, patch, String(changed(at(search), patch))]).toEqual([search, patch, next]);
});

it("offers a pin for everything that has no row in the sidebar", () => {
  for (const [search, filter] of [["", undefined], ["scope=owned", undefined], ["scope=collab", undefined], ["folder=work", undefined], ["scope=pinned", undefined], ["scope=feed", "?scope=feed"],
    ["scope=public", "?scope=public"], ["scope=owned&tag=a", "?scope=owned&tag=a"], ["scope=feed&tag=a", "?tag=a"], ["tag=a", "?tag=a"], ["scope=collab&folder=work", "?scope=collab&folder=work"]])
    expect([search, filterIn(at(search!))]).toEqual([search, filter]);
});
