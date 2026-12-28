import { afterEach, describe, expect, it, vi } from "vitest";
import {
  entryTrail, lastListing, prepareViewerNavigation, returnTrail, safeReturn, takeViewerHandoff, viewerFamily,
} from "@reslope/ui/reader/viewer-return";

const first = "https://example.com/s/a";
const second = "https://example.com/s/b";
const results = "/me?q=report";
const mount = "/reslope";

describe("Destinations offered by Back", () => {
  const current = "https://example.com/s/demo?version=2";
  const mounted = "https://example.com/reslope/s/demo";

  it("returns to the filtered list at its original anchor", () => {
    const list = "/me?tab=owned&q=report#list";
    expect(safeReturn(list, current)).toBe(list);
  });

  it.each([
    "/s/demo?version=1", "/s/demo/edit", "https://other.example/me", "/api/v1/artifacts", "",
  ])("omits %j from the current reader's choices", destination => {
    expect(safeReturn(destination, current)).toBeNull();
  });

  it("identifies the artifact without its mount but keeps the prefix on the way home", () => {
    expect(viewerFamily(mounted, mount)).toBe("/s/demo");
    expect(safeReturn("/reslope/?q=x", mounted, mount)).toBe("/reslope/?q=x");
  });

  it("counts a notification as the artifact it opens, and its list as none", () => {
    expect(viewerFamily("https://example.com/reslope/notifications/reply?message=m", mount)).toBe("/notifications/reply");
    expect(viewerFamily("https://example.com/notifications")).toBeNull();
  });

  it.each(["/me", "/reslope/api/v1/artifacts"])("omits %s on a mounted reader", destination => {
    expect(safeReturn(destination, mounted, mount)).toBeNull();
  });
});

describe("The sequence from a search to two publications", () => {
  it("uses the destination's history or handoff before extending the page just left", () => {
    const list = { href: "https://example.com/me?q=report", trail: [] };
    const a = { href: first, trail: entryTrail(first, undefined, undefined, list) };
    const b = { href: second, trail: entryTrail(second, undefined, undefined, a) };
    expect(a.trail).toEqual([results]);
    expect(b.trail).toEqual(["/s/a", results]);

    const back = { family: "/s/a", trail: a.trail };
    const forward = { family: "/s/b", trail: b.trail };
    expect(entryTrail(first, back, undefined, b)).toEqual(a.trail);
    expect(entryTrail(first, undefined, b.trail.slice(1), b)).toEqual(a.trail);
    expect(entryTrail(second, forward, undefined, a)).toEqual(b.trail);
    expect(entryTrail(first, undefined, undefined, null)).toEqual([]);
    expect(entryTrail(first, back, ["/me"], b)).toEqual([results]);
  });

  it("retains only the most recent version of each earlier publication", () => {
    expect(returnTrail(["/s/a?version=2", "/s/a?version=1", results], second)).toEqual(["/s/a?version=2", results]);
  });

  it("keeps the first 32 entries in order", () => {
    const visits = Array.from({ length: 33 }, (_, i) => "/s/report-" + i);
    expect(returnTrail(visits, first)).toEqual(visits.slice(0, 32));
  });
});

describe("Carrying the list across reader navigations", () => {
  function open(href: string, family: string, trail: string[]) {
    const values = new Map<string, string>();
    vi.stubGlobal("window", { location: { href } });
    vi.stubGlobal("history", { state: { artifactViewerReturn: { family, trail } } });
    vi.stubGlobal("sessionStorage", {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => values.set(name, value),
      removeItem: (name: string) => values.delete(name),
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("a language change without a referrer hands the list to the next page once", () => {
    open(first + "?lang=en", "/s/a", [results]);
    prepareViewerNavigation(first);
    expect(takeViewerHandoff(first)).toEqual([results]);
    expect(takeViewerHandoff(first)).toBeUndefined();
    prepareViewerNavigation(first);
    expect(takeViewerHandoff(first + "?version=other")).toBeUndefined();
  });

  it("finds the list behind any number of artifacts, and the home of the mount without one", () => {
    open("https://example.com/reslope/s/b", "/s/b", ["/reslope/s/a?version=2", "/reslope/notifications/reply", "/reslope/?folder=f&page=2"]);
    expect(lastListing(mount)).toBe("/?folder=f&page=2");
    open("https://example.com/reslope/s/b", "/s/b", ["/reslope?scope=owned"]);
    expect(lastListing(mount)).toBe("/?scope=owned");
    open("https://example.com/reslope/s/b", "/s/b", []);
    expect(lastListing(mount)).toBe("/");
    open(second, "/s/b", ["/s/a"]);
    expect(lastListing()).toBe("/");
  });

  it("a different version cannot consume a waiting return", () => {
    open(first + "?lang=en", "/s/a", [results]);
    prepareViewerNavigation(first);
    expect(takeViewerHandoff(first + "?version=other")).toBeUndefined();
    expect(takeViewerHandoff(first)).toEqual([results]);
  });

  it("Back drops one step even when every storage operation throws", () => {
    open(second, "/s/b", ["/s/a", "/me"]);
    const blocked = () => { throw new Error("Blocked"); };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    prepareViewerNavigation(first, true);
    expect(takeViewerHandoff(first)).toEqual(["/me"]);
    expect(takeViewerHandoff(first)).toBeUndefined();
  });

  it("restoring a fork leaves the return to its pinned original waiting", () => {
    const fork = "https://example.com/reslope/s/fork";
    const original = "/reslope/s/original?version=ver_fixture#preview";
    const list = "/reslope/?q=report&scope=owned&view=list#results";
    open(fork, "/s/fork", [original, list]);
    prepareViewerNavigation(original, true, mount);
    expect(takeViewerHandoff(fork, mount)).toBeUndefined();
    const destination = new URL(original, fork).href;
    expect(takeViewerHandoff(destination, mount)).toEqual([list]);
    expect(takeViewerHandoff(destination, mount)).toBeUndefined();
  });

  it.each([-1, 30_000])("discards a handoff aged %i ms", age => {
    vi.useFakeTimers();
    const start = Date.now();
    open(first + "?lang=en", "/s/a", [results]);
    prepareViewerNavigation(first);
    vi.setSystemTime(start + age);
    expect(takeViewerHandoff(first)).toBeUndefined();
    vi.setSystemTime(start);
    expect(takeViewerHandoff(first)).toBeUndefined();
  });
});
