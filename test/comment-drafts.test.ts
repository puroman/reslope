import { afterEach, describe, expect, it, vi } from "vitest";
import { createDraftShelf, draftKey, goesOnHere, mayResume, type Draft } from "@reslope/ui/comments/core/drafts";
import { storedDrafts } from "@reslope/ui/comments/core/stored-drafts";

const scope = { siteId: "site", versionId: "v2", entry: { kind: "main" as const } };
const share = { ...scope, entry: { kind: "share" as const, shareId: "client" } };
const anchor = { kind: "document" as const, schemaVersion: 1 as const, filePath: "index.html" };
const image = { id: "cat_one", name: "figure.png", mimeType: "image/png" as const, byteSize: 8, width: 2, height: 1 };
const reply = (change: Partial<Draft> = {}): Draft =>
  ({ kind: "reply", scope, threadId: "t1", body: "Text", requestId: "dc41869c-e1dd-46a2-93e1-7c58217737ae", updatedAt: Date.now(), ...change });
const comment = (change: Partial<Draft> = {}): Draft => ({ kind: "create", scope, anchor, body: "Text", requestId: null, updatedAt: Date.now(), ...change });

function memory() {
  const items = new Map<string, string>();
  const storage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); } };
  return { items, drafts: (user = "ada", site = "site") => storedDrafts(() => storage, user, site, Date.now) };
}
/** What comes back when the browser holds this under the reader's key. */
function reading(value: unknown) {
  const { items, drafts } = memory();
  items.set('artifact:comment-drafts:v1:["ada","site"]', typeof value === "string" ? value : JSON.stringify(value));
  return drafts().read();
}

describe("drafts in the browser", () => {
  it("come back for the same reader and artifact only", () => {
    const { drafts } = memory();
    const rich = reply({ body: "", bodyFormat: "lightweight", mentions: [], attachments: [image], sent: { body: "Before", bodyFormat: "plain", mentions: [], attachments: [] } });
    drafts().write([rich]);
    expect(drafts().read()).toEqual([rich]);
    expect(drafts("ben").read()).toEqual([]);
    expect(drafts("ada", "other").read()).toEqual([]);
  });

  it("are stored without the details of a discussion's own record", () => {
    const { drafts } = memory();
    drafts().write([reply({ scope: { ...scope, id: "space", createdAt: 1 } as typeof scope })]);
    expect(drafts().read()[0].scope).toEqual(scope);
  });

  it("are read under the key of an earlier release, which had no position", () => {
    const old = comment({ body: "Old" });
    expect(reading({ '["v2",{"kind":"main"},"create","",""]': old })).toEqual([old]);
  });

  it("are left out when they are broken, foreign, a week old or from the future", () => {
    const key = draftKey(reply());
    expect(reading({ [key]: reply() })).toHaveLength(1);
    for (const value of ["not json", { other: reply() }, { [key]: reply({ requestId: "not an id" }) }, { [key]: { ...reply(), scope: {} } },
      { [key]: { ...reply(), attachments: [{ ...image, token: "secret" }] } }, { [key]: { ...reply(), secret: 1 } },
      { [key]: reply({ updatedAt: Date.now() - 7 * 86_400_000 }) }, { [key]: reply({ updatedAt: Date.now() + 60_000 }) }]) {
      expect(reading(value)).toEqual([]);
    }
  });

  it("keep the newest 32 that say something", () => {
    const { drafts } = memory(), now = Date.now();
    drafts().write([reply({ threadId: "empty", body: " " }), ...Array.from({ length: 40 }, (_, n) => reply({ threadId: `t${n}`, updatedAt: now - n }))]);
    expect(drafts().read().map(({ threadId }) => threadId)).toEqual(Array.from({ length: 32 }, (_, n) => `t${n}`));
  });

  it("are empty when the browser gives no storage", () => {
    expect(storedDrafts(() => { throw new Error("Blocked"); }, "ada", "site", Date.now).read()).toEqual([]);
  });
});

describe("draft rules", () => {
  it("keep one draft per target", () => {
    const targets = [comment(), comment({ anchor: { ...anchor, filePath: "two.html" } }), comment({ scope: share }), comment({ scope: { ...scope, versionId: "v1" } }),
      reply(), reply({ threadId: "t2" }), reply({ kind: "edit", messageId: "m1" }), reply({ kind: "edit", messageId: "m2" })];
    expect(new Set(targets.map(draftKey)).size).toBe(targets.length);
    expect(draftKey(comment({ body: "Other", updatedAt: 1 }))).toBe(draftKey(comment()));
  });

  it("keep the keys that browsers already hold, which follow the order of an anchor's fields", () => {
    const base = { schemaVersion: 1 as const, filePath: "plan.pdf" }, rect = { x: 0, y: 0, width: 1, height: 0.5 };
    const key = (anchor: Draft["anchor"]) => JSON.parse(draftKey(comment({ anchor }))).at(-1);
    expect(key({ viewport: { width: 1280, height: 800 }, rect, quote: { exact: "Title", prefix: "a", suffix: "b" }, selector: "h1", ...base, filePath: "index.html", kind: "html" })).toBe("921234bc66e80335");
    expect(key({ ...base, kind: "image", filePath: "plan.png", region: { kind: "point", point: { x: 0.5, y: 0.25 } } })).toBe("6a57c0e4bcc758fa");
    expect(key({ ...base, kind: "pdf", page: 2, region: { kind: "rect", rect } })).toBe("7ee50ca7978875f2");
  });

  it("offer a draft only where its reader may see the discussion", () => {
    const manager = true, reader = false;
    const older = { ...scope, versionId: "v1" };
    expect(mayResume(comment(), scope, reader)).toBe(true);
    expect(mayResume(comment({ body: " " }), scope, manager)).toBe(false);
    expect(mayResume(comment({ scope: older }), scope, reader)).toBe(true);
    // The main discussion goes on across versions, so its replies do as well.
    expect(mayResume(reply({ scope: older }), scope, reader)).toBe(true);
    expect(mayResume(comment({ scope: share }), scope, reader)).toBe(false);
    expect(mayResume(comment({ scope: share }), scope, manager)).toBe(true);
    expect(mayResume(comment(), share, manager)).toBe(false);
    // A link that shows a newer version offers the new comment again, and the text of a reply to a discussion it no longer has. An edit has nowhere to go.
    expect(mayResume(comment({ scope: { ...share, versionId: "v1" } }), share, reader)).toBe(true);
    expect(mayResume(reply({ scope: { ...share, versionId: "v1" } }), share, reader)).toBe(true);
    expect(mayResume(reply({ kind: "edit", messageId: "m1", scope: { ...share, versionId: "v1" } }), share, reader)).toBe(false);
    expect(mayResume(comment({ scope: { ...scope, siteId: "other" } }), scope, manager)).toBe(false);
  });

  it("let a new comment go on here when its reader cannot open the version it was begun on", () => {
    const old = comment({ scope: { ...scope, versionId: "v1" } }), linked = comment({ scope: { ...share, versionId: "v1" } });
    expect([goesOnHere(old, scope, false), goesOnHere(old, scope, true), goesOnHere(comment(), scope, false)]).toEqual([true, false, false]);
    // Whoever visits through a link sees one version of it, whatever else they may open.
    expect([goesOnHere(linked, share, true), goesOnHere(linked, scope, false), goesOnHere(old, share, false)]).toEqual([true, false, false]);
    // The main discussion goes on across versions, a link's does not.
    expect([goesOnHere(reply({ scope: old.scope }), scope, false), goesOnHere(reply({ scope: linked.scope }), share, false)]).toEqual([false, true]);
  });

  it("put the last text on top even when the clock was set back", () => {
    let now = 1000;
    const shelf = createDraftShelf({ read: () => [reply({ updatedAt: 5000 })], write: () => {} }, () => now, () => false);
    shelf.keep(comment());
    now = 10;
    shelf.keep(reply({ threadId: "t2" }));
    expect(shelf.list().sort((a, b) => b.updatedAt - a.updatedAt)[0].threadId).toBe("t2");
  });

  it("hold on to a text the browser refused, and read the store again after a good save", () => {
    let full = true, stored = [reply()];
    const shelf = createDraftShelf({ read: () => stored, write: drafts => { if (full) throw new Error("Full"); stored = drafts; } }, () => 1, () => false);
    shelf.keep(comment());
    expect(shelf.save()).toBe(false);
    shelf.release();
    expect(shelf.list()).toHaveLength(2);
    full = false;
    expect(shelf.save()).toBe(true);
    shelf.release();
    stored = [];
    expect(shelf.list()).toEqual([]);
  });
});

describe("drafts in the desktop app", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  /** The module as a page loads it, over what the disk has. */
  async function desktop(items: Record<string, string> = {}) {
    const page = { reslopeSignedOut: false }, disk: Record<string, string> = Object.create({
      getItem: (key: string) => Object.hasOwn(disk, key) ? disk[key] : null, setItem: (key: string, text: string) => { disk[key] = text; }, removeItem: (key: string) => { delete disk[key]; },
    });
    Object.assign(disk, items);
    vi.stubGlobal("localStorage", disk);
    vi.stubGlobal("window", page);
    const { draftStorage } = await import("../apps/web/src/desktop/draft-storage");
    return { page, disk, drafts: (user = "ada") => storedDrafts(draftStorage, user, "site", Date.now) };
  }
  const place = (site: string) => `artifact:comment-drafts:v1:["ada","${site}"]`;

  it("are on the disk for the same reader only, and leave no empty entry", async () => {
    const { disk, drafts } = await desktop();
    drafts().write([reply()]);
    expect(drafts().read()).toEqual([reply({ updatedAt: expect.any(Number) as unknown as number })]);
    expect(drafts("ben").read()).toEqual([]);
    expect(Object.keys(disk)).toEqual([place("site")]);
    drafts().write([]);
    expect(Object.keys(disk)).toEqual([]);
  });

  it("go from the disk after a week, also those of artifacts that nobody opens again", async () => {
    const at = (updatedAt: number) => JSON.stringify({ one: reply({ updatedAt }) }), old = Date.now() - 8 * 86_400_000;
    const both = JSON.stringify({ old: reply({ updatedAt: old }), one: reply({ updatedAt: Date.now() }) });
    const { disk } = await desktop({ [place("old")]: at(old), [place("new")]: both, [place("empty")]: "{}", [place("damaged")]: "not json", "reslope:theme": "dark" });
    expect(Object.keys(disk)).toEqual([place("new"), "reslope:theme"]);
    expect(Object.keys(JSON.parse(disk[place("new")]))).toEqual(["one"]);
  });

  it("are not stored again by a page that is still there after a sign-out", async () => {
    const { page, disk, drafts } = await desktop();
    page.reslopeSignedOut = true;
    drafts().write([reply()]);
    expect([Object.keys(disk), drafts().read()]).toEqual([[], []]);
  });
});
