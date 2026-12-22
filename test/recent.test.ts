import { expect, it, vi } from "vitest";
import {
  addRecent, dropMissingRecent, forgetRecentEntrance, parseRecent, probeRecent,
  RECENT_LIMIT, recentHref, recentPreview, recentShelfItems, refreshRecent,
  removeRecent, serializeRecent, toSummary, type RecentEntry,
} from "@reslope/ui/feed/recent";

function visit(slug: string, time: number, fields?: Partial<RecentEntry>): RecentEntry {
  return {
    slug, title: "站点 " + slug, entry: "index.html", kind: "single", versionCount: 1,
    visitedAt: time, createdAt: time, updatedAt: time, ...fields,
  };
}

const saved = (...items: unknown[]) => JSON.stringify({ v: 1, items });
const slugs = (history: RecentEntry[]) => history.map(item => item.slug);
const reopen = (...history: RecentEntry[]) => parseRecent(serializeRecent(history));

it("shows the last page opened, including a return to the first page", () => {
  const first = addRecent([], visit("a", 1));
  expect(slugs(first)).toEqual(["a"]);
  const second = addRecent(first, visit("b", 2));
  expect(slugs(second)).toEqual(["b", "a"]);
  const back = addRecent(second, visit("a", 3));
  expect(slugs(back)).toEqual(["a", "b"]);
  expect(back[0].visitedAt).toBe(3);
});

it("opening the same page twice replaces its title and version count", () => {
  const before = addRecent([], visit("a", 1));
  const after = addRecent(before, visit("a", 2, { title: "新标题", versionCount: 4 }));
  expect(after).toMatchObject([{ slug: "a", title: "新标题", versionCount: 4, visitedAt: 2 }]);
});

it("uses opening order even if a previous device was years ahead", () => {
  const future = 9_999_999_999_999;
  expect(slugs(addRecent([visit("old", future)], visit("fresh", 1)))).toEqual(["fresh", "old"]);
  const next = addRecent([visit("stale", future)], visit("just-opened", 1));
  expect(slugs(reopen(...next))).toEqual(["just-opened", "stale"]);
});

it("restores each tab's saved list before the next visit", () => {
  let storage: string | null = null;
  for (const page of [visit("a", 500), visit("b", 100), visit("c", 300)]) {
    storage = serializeRecent(addRecent(parseRecent(storage), page));
  }
  expect(slugs(parseRecent(storage))).toEqual(["c", "b", "a"]);
});

it("keeps fifty slots, taking new visits at the front and reading saved rows from the front", () => {
  expect(RECENT_LIMIT).toBe(50);
  const numbered = (count: number) => Array.from({ length: count }, (_, n) => visit("s" + n, n));
  const history = numbered(RECENT_LIMIT + 12).reduce<RecentEntry[]>((rows, page) => addRecent(rows, page), []);
  expect(slugs(history)).toEqual(Array.from({ length: 50 }, (_, i) => "s" + (61 - i)));
  const stored = parseRecent(saved(...numbered(RECENT_LIMIT + 20)));
  expect(slugs(stored)).toEqual(Array.from({ length: 50 }, (_, i) => "s" + i));
});

it("forgetting one page and then an unknown page leaves the other visit intact", () => {
  const rest = removeRecent([visit("a", 2), visit("b", 1)], "a");
  expect(rest).toEqual([visit("b", 1)]);
  expect(removeRecent(rest, "nope")).toEqual([visit("b", 1)]);
});

it("reads both the current envelope and an earlier list without an envelope", () => {
  const history = [visit("a", 2), visit("b", 1)];
  expect(serializeRecent(history)).toBe(saved(...history));
  expect(reopen(...history)).toEqual(history);
  expect(parseRecent(JSON.stringify([visit("a", 1)]))).toEqual([visit("a", 1)]);
});

it("starts empty for missing, truncated or wrongly shaped storage", () => {
  for (const input of [null, "", "not json", "42", '"a string"', "[", "null", "{}", '{"items":"nope"}']) {
    expect(parseRecent(input), String(input)).toEqual([]);
  }
});

it("skips unusable rows and keeps the first occurrence even with an older timestamp", () => {
  expect(slugs(parseRecent(saved({ title: "无 slug" }, null, 7, visit("ok", 1))))).toEqual(["ok"]);
  const duplicates = saved(visit("a", 1), visit("b", 5), visit("a", 9));
  expect(parseRecent(duplicates)).toEqual([visit("a", 1), visit("b", 5)]);
});

it("builds a card from a slug and time alone", () => {
  expect(parseRecent(saved({ slug: "a", visitedAt: 5 }))).toEqual([{
    title: "a", slug: "a", entry: "index.html", kind: "single",
    visitedAt: 5, updatedAt: 5, createdAt: 5, versionCount: 1,
  }]);
  expect(parseRecent(saved({ slug: "a", kind: "wat", visitedAt: 1 }))[0].kind).toBe("single");
  const broken = '{"v":1,"items":[{"slug":"a","visitedAt":null,"updatedAt":"soon","versionCount":-3}]}';
  expect(parseRecent(broken)).toMatchObject([{ visitedAt: 0, updatedAt: 0, versionCount: 0 }]);
});

it("keeps the visit time off the directory card", () => {
  expect(toSummary(visit("a", 7))).toStrictEqual({
    title: "站点 a", slug: "a", createdAt: 7, updatedAt: 7,
    kind: "single", entry: "index.html", versionCount: 1,
  });
});

it("distinguishes a named author, an anonymous author and an unknown author", () => {
  for (const authorName of ["Ada", null]) {
    const [restored] = reopen(visit("a", 7, { authorName }));
    expect(restored.authorName).toBe(authorName);
    expect(toSummary(restored).authorName).toBe(authorName);
  }
  for (const authorName of [undefined, 42, {}, "   "]) {
    const raw = JSON.stringify([{ ...visit("a", 7), authorName }]);
    const [restored] = parseRecent(raw);
    expect(restored.slug).toBe("a");
    expect(restored.authorName).toBeUndefined();
  }
});

it("uses the recorded author when the directory has no byline", () => {
  for (const route of [{}, { shareToken: "share", versionId: "old" }]) {
    const history = [visit("a", 7, { ...route, authorName: "Ada" })];
    const [card] = recentShelfItems(history, [toSummary(visit("a", 20))]);
    expect(card.summary.authorName).toBe("Ada");
  }
});

it.each([
  ["title", visit("b", 10), visit("b", 99, { title: "Renamed" }), { title: "Renamed" }],
  ["author", visit("b", 10, { authorName: "Old name" }), visit("b", 99, { authorName: "New name" }), { authorName: "New name" }],
] as const)("a background change to the %s keeps the visit in place", (_, previous, latest, change) => {
  const history = refreshRecent([visit("a", 20), previous], latest);
  expect(slugs(history)).toEqual(["a", "b"]);
  expect(history[1]).toMatchObject({ ...change, visitedAt: 10 });
});

it("keeps unlisted pages between their neighbours even with no directory response", () => {
  const history = [visit("a", 3), visit("b", 2), visit("c", 1)];
  const known = [toSummary(visit("a", 3)), toSummary(visit("c", 1))];
  expect(recentShelfItems(history, known).map(card => card.summary.slug)).toEqual(["a", "b", "c"]);
  expect(recentShelfItems([visit("a", 1)], []).map(card => card.summary.slug)).toEqual(["a"]);
});

it.each([
  [{ shareToken: "share" }, "/v/share", "&share=share"],
  [{ versionId: "old" }, "/s/a?version=old", "&v=old"],
  [{ shareToken: "share", versionId: "old" }, "/v/share?version=old", "&share=share&v=old"],
] as const)("keeps %s on its recorded version as the site goes down and returns", (route, href, params) => {
  const opened = visit("a", 7, { ...route, title: "Pinned title" });
  const latest = { ...toSummary(visit("a", 20)), title: "Latest title", takenDownAt: 42 };
  const [card] = recentShelfItems([opened], [latest]);
  expect(card.summary).toEqual({ ...toSummary(opened), takenDownAt: 42 });
  expect(card.visitedAt).toBe(7);
  expect(card.href).toBe(recentHref(opened));
  expect(card.href).toBe(href);
  expect(card.preview).toBe(recentPreview(opened));
  expect(card.preview).toBe("/api/preview/a?thumb=1" + params);
  const [restored] = recentShelfItems([opened], [{ ...latest, takenDownAt: null }]);
  expect(restored.summary.takenDownAt).toBeNull();
  expect(recentShelfItems([opened], [])[0].summary.title).toBe("Pinned title");
});

it("returns to a document through its original share and version", () => {
  const document = visit("doc", 123, { kind: "document", shareToken: "share_abc", versionId: "v_old" });
  const [restored] = reopen(document);
  expect(restored).toEqual(document);
  expect(recentHref(restored)).toBe("/v/share_abc?version=v_old");
  expect(recentPreview(restored)).toBe("/api/preview/doc?thumb=1&share=share_abc&v=v_old");
});

it("quotes the entire share identifier as one path component", () => {
  const link = visit("a", 1, { shareToken: "//evil.test/#" });
  expect(recentHref(link)).toBe("/v/%2F%2Fevil.test%2F%23");
});

it("a failed site URL must match the saved version and cannot erase a share", () => {
  const a = visit("a", 1, { versionId: "old" });
  const b = visit("b", 2, { shareToken: "live" });
  expect(forgetRecentEntrance([a, b], "/s/a", "?version=old")).toEqual([b]);
  expect(forgetRecentEntrance([a, b], "/s/a", "?version=other")).toEqual([a, b]);
  expect(forgetRecentEntrance([b], "/s/b", "")).toEqual([b]);
});

it("a failed share can omit the pin but cannot name a different share or version", () => {
  const pinned = visit("a", 1, { shareToken: "dead", versionId: "pinned" });
  const failed = (path: string, query: string) => forgetRecentEntrance([pinned], path, query);
  expect(failed("/v/dead", "")).toEqual([]);
  expect(failed("/v/another", "")).toEqual([pinned]);
  expect(failed("/v/dead", "?version=other")).toEqual([pinned]);
});

const directory = [toSummary(visit("mine", 1))];
const preview = (slug: string) => recentPreview(visit(slug, 0));

it("asks only about pages missing from the directory and decides only on gone or taken down", async () => {
  const replies = new Map<string, number | Error>([
    [preview("gone"), 404],
    [preview("down"), 410],
    [preview("flaky"), 503],
    [preview("ok"), 200],
    [preview("offline"), new TypeError("No connection")],
  ]);
  const read = vi.fn(async (url: string) => {
    const reply = replies.get(url)!;
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const history = ["mine", "gone", "down", "flaky", "ok", "offline"].map((slug, index) => visit(slug, index));

  const verdicts = await probeRecent(history, directory, read);
  expect(read.mock.calls.map(([url]) => url)).toEqual([...replies.keys()]);
  expect([...verdicts].sort()).toEqual([[preview("down"), "taken_down"], [preview("gone"), "missing"]]);
});

it("starts at most three preview reads by default", async () => {
  const history = ["a", "b", "c", "d", "e"].map((slug, index) => visit(slug, index));
  let active = 0, peak = 0;
  await probeRecent(history, [], async () => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return 200;
  });
  expect(peak).toBe(3);
});

it("shows a broken link even while the page itself is listed", async () => {
  const link = visit("mine", 2, { shareToken: "expired", versionId: "first" });
  const requests: string[] = [];
  const answers = await probeRecent([link], directory, async url => {
    requests.push(url);
    return 404;
  });
  expect(requests).toEqual([recentPreview(link)]);
  expect(recentShelfItems([link], directory, answers)[0].unavailable).toBe("missing");
});

it("resumes checking with the first unchecked page", async () => {
  const requests: string[] = [];
  const history = [visit("a", 1), visit("b", 2)];
  await probeRecent(history, [], async url => {
    requests.push(url);
    return 200;
  }, new Set([recentPreview(visit("a", 1))]));
  expect(requests).toEqual([recentPreview(visit("b", 2))]);
});

it("a known working page overrides a previous missing status for its direct link", () => {
  const history = [visit("gone", 2), visit("mine", 1), visit("other", 0)];
  const unavailable = new Map([[preview("gone"), "missing"], [preview("mine"), "missing"]] as const);
  const cards = recentShelfItems(history, directory, unavailable);
  expect(cards.map(card => card.unavailable)).toEqual(["missing", undefined, undefined]);
});

it("cleanup keeps a taken-down page and a second route to a missing page", () => {
  const alternate = visit("gone", 3, { shareToken: "tok" });
  const answers = new Map([[preview("gone"), "missing"], [preview("down"), "taken_down"]] as const);
  const history = [visit("gone", 2), visit("down", 1), alternate];
  expect(dropMissingRecent(history, answers)).toEqual([
    visit("down", 1), visit("gone", 3, { shareToken: "tok" }),
  ]);
});
