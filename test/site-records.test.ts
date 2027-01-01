import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RecordQuery } from "@reslope/contracts/hosted-sites";
import { rbacQuery } from "@/lib/db";
import { getDataStore } from "@/lib/data/store";
import { hostedSiteReader } from "@/lib/hosted-site-reader";
import { runDue } from "@/lib/site-records";
import { account, audited, call, grant, liveSite, notices, sitesOff, sitesOn, type Account } from "./fixtures/sites-api";

beforeEach(() => sitesOn());
afterEach(sitesOff);

const fields = {
  slug: { type: "slug", required: true }, title: { type: "string", required: true, maxLength: 120 }, body: { type: "markdown" }, tags: { type: "strings" }, cover: { type: "asset" },
  publishedAt: { type: "date" }, rank: { type: "number" }, internalNotes: { type: "string" },
};
const rules = (more: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => JSON.stringify({
  schemaVersion: 1, collections: { posts: { public: true, publicFields: ["slug", "title", "body", "tags", "cover", "publishedAt", "rank"], fields: { ...fields, ...extra } }, secrets: { fields: { title: { type: "string" } } } },
  routes: [{ path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug" }], ...more,
});
const files = (text = rules()) => ({ "reslope.site.json": text, "public/index.html": "<h1>Home</h1>", "public/img/a.png": "x", "templates/post.html": "{{ record.title }}" });
type Live = Awaited<ReturnType<typeof liveSite>>;
const post = (slug: string, more: object = {}) => ({ data: { slug, title: `Title of ${slug}`, ...more } });
const create = (site: Live, slug: string, more: object = {}, options: object = {}) => site.ask("POST", site.at + "/records/posts", { id: slug, ...post(slug, more), ...options });
const open = async (site: Live, query: Partial<RecordQuery> = {}) => {
  const state = await hostedSiteReader.state(site.host);
  return state.kind === "site" ? hostedSiteReader.records(site.host, state.version, { collection: "posts", limit: 100, offset: 0, ...query }) : null;
};
const slugs = async (site: Live, query: Partial<RecordQuery> = {}) => (await open(site, query))?.items.map(item => item.slug);
const code = async (token: string | Account, method: string, path: string, body?: unknown) => { const answer = await call(token, method, path, body); return answer.json?.code ?? answer.status; };

describe("drafts and publication", () => {
  it("keeps a draft away from visitors until exactly that revision is published", async () => {
    const owner = await account(), site = await liveSite(owner, files()), { record, data } = await create(site, "first", { internalNotes: "secret", body: "One" });
    expect(data.internalNotes).toBe("secret");
    expect(record).toMatchObject({ id: "first", state: "draft", published: false, revision: { number: 1, slug: "first" } });
    expect(await slugs(site)).toEqual([]);
    const one = await site.ask("POST", site.at + "/records/posts/first/publish", { revision: record.revision.id });
    expect(one.record).toMatchObject({ published: true, changed: false, path: "/blog/first" });
    const edited = await site.ask("PATCH", site.at + "/records/posts/first", { data: { title: "Second", body: null }, expectedRevision: record.revision.id });
    expect(edited.data).toEqual({ slug: "first", title: "Second", internalNotes: "secret" });
    expect(edited.record).toMatchObject({ published: true, changed: true });
    const { items } = (await open(site))!;
    expect(items[0]).toMatchObject({ id: "first", slug: "first", data: { title: "Title of first", body: "One" } });
    expect(JSON.stringify(items)).not.toContain("secret");
    expect(await code(site.token, "PATCH", site.at + "/records/posts/first", { data: { title: "Third" }, expectedRevision: record.revision.id })).toBe("revision_conflict");
    expect(await notices(owner)).toContain('posts/first on "My site" was published.');
    expect((await audited("record_publish"))[0]).toMatchObject({ target: "posts/first", result: "done", credential_name: "Agent", counted: "publishesPerHour" });

    await site.ask("POST", site.at + "/records/posts/first/unpublish", {});
    expect(await slugs(site)).toEqual([]);
    expect((await site.ask("GET", site.at + "/records/posts/first")).data.title).toBe("Second");
  });

  it("writes and publishes in one call, and moves the public generation", async () => {
    const site = await liveSite(await account(), files()), before = await hostedSiteReader.state(site.host);
    await create(site, "draft");
    expect(await hostedSiteReader.state(site.host)).toEqual(before);
    await create(site, "now", {}, { publish: true });
    expect(await slugs(site)).toEqual(["now"]);
    const after = await hostedSiteReader.state(site.host);
    expect(after.kind === "site" && before.kind === "site" && after.generation !== before.generation).toBe(true);
  });

  it("refuses what does not fit the fields, and says which field", async () => {
    const site = await liveSite(await account(), files());
    const answer = await call(site.token, "POST", site.at + "/records/posts", { data: { slug: "Not a slug", title: " ", tags: "one", publishedAt: "2026-02-31", extra: 1 } });
    expect([answer.status, answer.json.code]).toEqual([422, "invalid_record"]);
    expect(answer.json.details.issues.map((issue: { field: string }) => issue.field).sort()).toEqual(["extra", "publishedAt", "slug", "tags", "title"]);
    expect(await code(site.token, "POST", site.at + "/records/other", post("a"))).toBe("unknown_collection");
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("a"), id: "../x" })).toBe("invalid_input");
    await create(site, "a", { cover: "/img/a.png" }, { publish: true });
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("b", { cover: "/img/missing.png" }), publish: true })).toBe("invalid_record");
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("b", { cover: "med_unknown" }), publish: true })).toBe("invalid_record");
    expect((await site.ask("GET", site.at + "/records?collection=posts")).records).toHaveLength(1);
  });

  it("gives a slug to one record alone, redirects an old one on request and frees it", async () => {
    const site = await liveSite(await account(), files());
    await create(site, "one", {}, { publish: true });
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("one"), id: "other" })).toBe("slug_taken");
    const results = await Promise.all([1, 2].map(async index => (await call(site.token, "POST", site.at + "/records/posts", { ...post("same"), id: `r${index}` })).status));
    expect(results.sort()).toEqual([200, 409]);

    await site.ask("PATCH", site.at + "/records/posts/one", { data: { slug: "two" }, publish: true, redirectOldSlug: true });
    expect(await open(site, { slug: "one" })).toEqual({ items: [], total: 0, moved: "two" });
    expect(await slugs(site, { slug: "two" })).toEqual(["two"]);
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("one"), id: "other" })).toBe("slug_taken");
    await site.ask("DELETE", site.at + "/site/slugs/posts/one");
    expect(await open(site, { slug: "one" })).toEqual({ items: [], total: 0 });
    await create(site, "other", { slug: "one" });
    expect(await code(site.token, "DELETE", site.at + "/site/slugs/posts/two")).toBe("slug_in_use");
    // A slug that only a draft had is free as soon as the draft has another.
    await site.ask("PATCH", site.at + "/records/posts/other", { data: { slug: "three" } });
    await create(site, "fourth", { slug: "one" });
  });
});

describe("what visitors read", () => {
  it("filters, orders and counts published records of public collections alone", async () => {
    const site = await liveSite(await account(), files());
    await create(site, "old", { publishedAt: "2024-01-01", tags: ["a", "b"], rank: 10 }, { publish: true });
    await create(site, "new", { publishedAt: "2025-01-01", tags: ["b"], rank: 9 }, { publish: true });
    await create(site, "middle", { publishedAt: "2024-06-01", tags: ["bb"], rank: 100 }, { publish: true });
    await site.ask("POST", site.at + "/records/secrets", { data: { title: "x" }, publish: true });
    expect(await slugs(site)).toEqual(["new", "middle", "old"]);
    expect(await slugs(site, { orderBy: ["rank", "asc"] })).toEqual(["new", "old", "middle"]);
    expect(await slugs(site, { orderBy: ["title", "asc"] })).toEqual(["middle", "new", "old"]);
    expect(await slugs(site, { filter: { field: "tags", op: "array-contains", value: "b" } })).toEqual(["new", "old"]);
    expect(await slugs(site, { filter: { field: "rank", op: "eq", value: 100 } })).toEqual(["middle"]);
    expect(await slugs(site, { filter: { field: "internalNotes", op: "eq", value: "x" } })).toEqual([]);
    const page = (await open(site, { limit: 1, offset: 1 }))!;
    expect([page.total, page.items[0].slug, page.items[0].publishedAt]).toEqual([3, "middle", "2024-06-01T00:00:00.000Z"]);
    expect(await open(site, { collection: "secrets" })).toBeNull();
    expect(await open(site, { collection: "constructor" })).toBeNull();
  });

  it("keeps translations together and falls back where one is missing", async () => {
    const site = await liveSite(await account(), files(rules({ site: { locales: { default: "en", others: ["de", "fr"], fallback: "en" } }, routes: [{ path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug", locales: true }] })));
    await create(site, "hello", {}, { publish: true });
    await create(site, "only-english", {}, { publish: true });
    const german = await site.ask("POST", site.at + "/records/posts", { ...post("hallo"), id: "hello-de", locale: "de", translationOf: "hello", publish: true });
    expect(german.record).toMatchObject({ locale: "de", path: "/de/blog/hallo", translationOf: "hello" });
    expect((await slugs(site, { locale: "de" }))!.sort()).toEqual(["hallo", "only-english"]);
    expect((await slugs(site, { locale: "en" }))!.sort()).toEqual(["hello", "only-english"]);
    expect((await open(site, { locale: "de", slug: "hallo" }))!.items[0].translations).toEqual([{ locale: "en", slug: "hello" }, { locale: "de", slug: "hallo" }]);
    expect(await slugs(site, { locale: "de", slug: "hello" })).toEqual([]);
    expect(await slugs(site, { locale: "de", slug: "only-english" })).toEqual(["only-english"]);
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("nochmal"), locale: "de", translationOf: "hello" })).toBe("translation_exists");
    expect(await code(site.token, "POST", site.at + "/records/posts", { ...post("x"), locale: "es" })).toBe("unknown_locale");
  });
});

describe("plans", () => {
  const plan = async (site: Live, slug: string, ahead = 3_600_000) => site.ask("POST", site.at + "/records/posts", { id: slug, ...post(slug), publishAt: new Date(Date.now() + ahead).toISOString() });
  it("publishes the planned revision once, although the draft went on", async () => {
    const owner = await account(), site = await liveSite(owner, files()), { record, plan: made } = await plan(site, "later");
    expect(made).toMatchObject({ state: "waiting", revision: record.revision.id });
    await site.ask("PATCH", site.at + "/records/posts/later", { data: { title: "Edited after the plan" } });
    expect(await slugs(site)).toEqual([]);
    expect(await runDue(Date.now())).toBe(0);
    const due = Date.now() + 3_700_000;
    // Before the timer: a visitor asks first.
    await hostedSiteReader.state(site.host, due);
    expect((await open(site))!.items.map(item => item.data.title)).toEqual(["Title of later"]);
    expect(await runDue(due)).toBe(0);
    expect((await site.ask("GET", site.at + "/site/schedules?state=done")).plans).toHaveLength(1);
    expect(await notices(owner)).toContain('posts/later on "My site" was published as planned.');
  });

  it("asks again when the time has come, and tells the owner when it may not", async () => {
    const owner = await account(), site = await liveSite(owner, files());
    for (const slug of ["cancelled", "revoked", "misfit"]) await plan(site, slug);
    await site.ask("DELETE", site.at + "/records/posts/cancelled/schedule");
    await rbacQuery("UPDATE hosted_sites_grants SET scopes='[\"sites:write\"]'");
    expect(await runDue(Date.now() + 3_700_000)).toBe(0);
    expect(await slugs(site)).toEqual([]);
    const plans = (await call(owner, "GET", site.at + "/site/schedules")).json.plans as { record: string; state: string; reason: string }[];
    expect(Object.fromEntries(plans.map(one => [one.record, `${one.state} ${one.reason}`]))).toEqual({ cancelled: "cancelled cancelled", revoked: "failed site_publish_required", misfit: "failed site_publish_required" });
    expect((await notices(owner)).filter(message => message.includes("was not published as planned"))).toHaveLength(2);
  });

  it("ends with the token that made it", async () => {
    const owner = await account(), site = await liveSite(owner, files());
    await plan(site, "later");
    const grants = (await call(site.managing, "GET", "/api/v1/me/agent-grants")).json.grants;
    await call(site.managing, "DELETE", `/api/v1/me/agent-grants/${grants[0].id}`);
    expect(await runDue(Date.now() + 3_700_000)).toBe(0);
    expect((await call(owner, "GET", site.at + "/site/schedules")).json.plans[0].state).toBe("cancelled");
  });
});

describe("the way back", () => {
  it("rolls one record back as a new revision and leaves the draft alone", async () => {
    const site = await liveSite(await account(), files()), { record } = await create(site, "a", {}, { publish: true });
    await site.ask("PATCH", site.at + "/records/posts/a", { data: { title: "Bad" }, publish: true });
    await site.ask("PATCH", site.at + "/records/posts/a", { data: { title: "In work" } });
    const back = await site.ask("POST", site.at + "/records/posts/a/rollback", { revision: record.revision.id });
    expect(back.record).toMatchObject({ changed: true, publishedRevision: { number: 4 } });
    expect((await open(site))!.items[0].data.title).toBe("Title of a");
    expect((await site.ask("GET", site.at + "/records/posts/a")).data.title).toBe("In work");
    const { revisions } = await site.ask("GET", site.at + "/records/posts/a/revisions");
    expect(revisions.map((one: { number: number }) => one.number)).toEqual([4, 3, 2, 1]);
    expect(await code(site.token, "POST", site.at + "/records/posts/a/rollback", { revision: revisions[1].id })).toBe("never_published");
    expect((await site.ask("POST", site.at + "/records/posts/a/restore", { revision: record.revision.id })).data.title).toBe("Title of a");
  });

  it("rolls a whole site back to one moment, or changes nothing", async () => {
    const site = await liveSite(await account(), files());
    await create(site, "a", {}, { publish: true });
    const moment = (await site.ask("GET", site.at + "/site/history")).publications[0];
    const next = await site.ask("PATCH", site.at + "/site/files", { set: { "public/index.html": "<h1>New</h1>", "reslope.site.json": rules({}, { summary: { type: "string" } }) } });
    await site.ask("POST", site.at + "/site/publish", { version: next.version });
    await create(site, "b", { summary: "only the new version has this" }, { publish: true });
    await site.ask("PATCH", site.at + "/records/posts/a", { data: { title: "Bad" }, publish: true });
    // The record b does not fit the earlier version.
    expect(await code(site.token, "POST", site.at + "/site/rollback", { version: site.version })).toBe("records_do_not_fit");
    expect((await hostedSiteReader.state(site.host) as { version: string }).version).toBe(next.version);
    const back = await site.ask("POST", site.at + "/site/rollback", { publication: moment.id, records: true });
    expect(back).toMatchObject({ version: site.version });
    expect((await open(site))!.items.map(item => item.data.title)).toEqual(["Title of a"]);
    expect((await site.ask("GET", site.at + "/records/posts/b")).record.published).toBe(false);
  });

  it("keeps every published revision and the latest drafts", async () => {
    await sitesOff(); sitesOn({ RESLOPE_SITES_DRAFT_REVISIONS: "3" });
    const site = await liveSite(await account(), files());
    await create(site, "a", {}, { publish: true });
    for (let index = 0; index < 6; index++) await site.ask("PATCH", site.at + "/records/posts/a", { data: { title: `Draft ${index}` } });
    expect((await site.ask("GET", site.at + "/records/posts/a/revisions")).revisions.map((one: { number: number }) => one.number)).toEqual([7, 6, 5, 1]);
  });
});

describe("versions and records", () => {
  it("refuses a version that published records do not fit, unless they come along", async () => {
    const site = await liveSite(await account(), files()), { record } = await create(site, "a", {}, { publish: true });
    const next = await site.ask("PATCH", site.at + "/site/files", { set: { "reslope.site.json": rules({}, { summary: { type: "string", required: true } }) } });
    const refused = await call(site.token, "POST", site.at + "/site/publish", { version: next.version });
    expect([refused.status, refused.json.code, refused.json.details.records[0].id]).toEqual([409, "records_do_not_fit", "a"]);
    const draft = await site.ask("PATCH", site.at + "/records/posts/a", { data: { summary: "Short" } });
    expect(await code(site.token, "POST", site.at + "/records/posts/a/publish", { revision: draft.record.revision.id })).toBe("invalid_record");
    await site.ask("POST", site.at + "/site/publish", { version: next.version, records: [{ collection: "posts", record: "a", revision: draft.record.revision.id }] });
    expect((await open(site))!.total).toBe(1);
    expect((await site.ask("GET", site.at + "/records/posts/a")).record.publishedRevision.id).not.toBe(record.revision.id);
  });

  it("imports many records or none", async () => {
    const site = await liveSite(await account(), files()), many = (count: number) => Array.from({ length: count }, (_, index) => ({ collection: "posts", id: `p${index}`, ...post(`p${index}`) }));
    const wrong = await call(site.token, "POST", site.at + "/site/records/import", { records: [...many(2), { collection: "posts", data: { slug: "x" } }, { collection: "posts", ...post("p0") }] });
    expect([wrong.status, wrong.json.code, wrong.json.details.records.map((one: { index: number }) => one.index)]).toEqual([422, "invalid_records", [2, 3]]);
    expect((await site.ask("GET", site.at + "/records")).records).toEqual([]);
    expect(await site.ask("POST", site.at + "/site/records/import", { records: many(50), publish: true })).toMatchObject({ created: 50, updated: 0, published: 50 });
    expect((await open(site))!.total).toBe(50);
    expect(await site.ask("POST", site.at + "/site/records/import", { records: many(3) })).toMatchObject({ created: 0, updated: 3, published: 0 });
  });
});

describe("rights", () => {
  it("separates writing from publishing, and covers every host name", async () => {
    const owner = await account(), site = await liveSite(owner, files()), { record } = await create(site, "a");
    const limited = async (terms: object) => (await grant(site.managing, { artifacts: [site.slug], ...terms })).token;
    const writer = await limited({ scopes: ["sites:write"] }), elsewhere = await limited({ scopes: ["sites:write", "sites:publish"], hostnames: ["else.example.dev"] });
    const publish = [site.at + "/records/posts/a/publish", { revision: record.revision.id }] as const;
    expect(await code(writer, "POST", ...publish)).toBe("insufficient_scope");
    expect(await code(writer, "POST", site.at + "/records/posts", { ...post("b"), publish: true })).toBe("insufficient_scope");
    expect(await code(writer, "POST", site.at + "/records/posts", { ...post("b"), publishAt: "2030-01-01" })).toBe("insufficient_scope");
    expect(await code(elsewhere, "POST", ...publish)).toBe("hostname_not_granted");
    expect(await code(elsewhere, "POST", site.at + "/records/posts", { ...post("b"), publish: true })).toBe("hostname_not_granted");
    expect(await code(await account(), "GET", site.at + "/records")).toBe("not_found");
    expect((await site.ask("GET", site.at + "/records")).records).toHaveLength(1);
    await site.ask("POST", ...publish);
    expect(await code(writer, "DELETE", site.at + "/records/posts/a")).toBe("published");
    await site.ask("POST", site.at + "/records/posts/a/archive", {});
    expect(await code(writer, "DELETE", site.at + "/records/posts/a")).toBe("insufficient_scope");
    await site.ask("DELETE", site.at + "/records/posts/a");
    expect(await code(site.token, "GET", site.at + "/records/posts/a")).toBe("not_found");
  });

  it("counts a publication inside a write against the limit", async () => {
    const site = await liveSite(await account(), files()), { token } = await grant(site.managing, { scopes: ["sites:write", "sites:publish"], artifacts: [site.slug], hostnames: [site.host], limits: { publishesPerHour: 1 } });
    expect(await code(token, "POST", site.at + "/records/posts", { id: "a", ...post("a"), publish: true })).toBe(200);
    expect(await code(token, "POST", site.at + "/records/posts", { id: "b", ...post("b"), publish: true })).toBe("limit_reached");
    expect(await code(token, "POST", site.at + "/records/posts", { id: "b", ...post("b") })).toBe(200);
  });
});

describe("artifact data", () => {
  const data = (by: Account, slug: string, body: object, kind = "read") => call(by, "POST", `/api/v1/artifacts/${slug}/data/${kind}`, body);
  it("reads and writes records as drafts through the data tools", async () => {
    const owner = await account(), site = await liveSite(owner, files());
    const wrong = await data(owner, site.slug, { action: "set", path: "posts/a", data: { title: "No slug" } }, "write");
    expect([wrong.status, wrong.json.code]).toEqual([400, "invalid_argument"]);
    const first = await data(owner, site.slug, { action: "set", path: "posts/a", ...post("a") }, "write");
    expect(first.json.writes, first.text).toEqual([{ path: "posts/a", version: 1 }]);
    expect((await data(owner, site.slug, { action: "update", path: "posts/a", data: { title: "New" }, if_version: 5 }, "write")).status).toBe(409);
    expect((await data(owner, site.slug, { action: "update", path: "posts/a", data: { title: "New" }, if_version: 1 }, "write")).json.writes[0].version).toBe(2);
    expect((await data(owner, site.slug, { action: "get", path: "posts/a" })).json.document).toMatchObject({ version: 2, data: { slug: "a", title: "New" } });
    expect((await data(owner, site.slug, { action: "query", path: "posts", where: [{ field: "title", op: "==", value: "New" }] })).json.documents).toHaveLength(1);
    expect(await slugs(site)).toEqual([]);
    const { record } = await site.ask("GET", site.at + "/records/posts/a");
    await site.ask("POST", site.at + "/records/posts/a/publish", { revision: record.revision.id });
    expect((await data(owner, site.slug, { action: "delete", path: "posts/a", if_version: 2 }, "write")).status).toBe(409);
    expect((await data(owner, site.slug, { action: "batch", writes: [{ action: "set", path: "posts/b", ...post("b") }, { action: "set", path: "other/b", data: {} }] }, "write")).status).toBe(400);
    expect((await call(owner, "GET", `/api/v1/artifacts/${site.slug}/data`)).json.collections).toEqual([{ path: "posts", count: 1 }]);
  });

  it("moves existing documents once, all of them or none, and keeps the copy until it is removed", async () => {
    const owner = await account(), { "templates/post.html": _template, ...plain } = files(JSON.stringify({ schemaVersion: 1 })), site = await liveSite(owner, plain);
    await getDataStore().write(site.id, { updatedBy: owner.id, writes: [{ action: "set", path: "posts/one", data: { slug: "one", title: "One" } }, { action: "set", path: "posts/two", data: { slug: "two" } }, { action: "set", path: "votes/x", data: { up: 1 } }] });
    const next = await site.ask("PATCH", site.at + "/site/files", { set: files() });
    const refused = await call(site.token, "POST", site.at + "/site/publish", { version: next.version });
    expect([refused.json.code, refused.json.details.documents]).toMatchObject(["documents_do_not_fit", [{ id: "two", issues: [{ field: "title" }] }]]);
    expect((await site.ask("GET", site.at + "/records")).records).toEqual([]);
    await getDataStore().write(site.id, { updatedBy: owner.id, writes: [{ action: "update", path: "posts/two", data: { title: "Two" } }] });
    await site.ask("POST", site.at + "/site/publish", { version: next.version });
    expect((await site.ask("GET", site.at + "/records")).records.map((one: { id: string; published: boolean }) => [one.id, one.published]).sort()).toEqual([["one", false], ["two", false]]);
    expect((await site.ask("GET", site.at + "/site/data-copies?collection=posts")).documents).toHaveLength(2);
    expect(await site.ask("DELETE", site.at + "/site/data-copies/posts")).toMatchObject({ removed: 2 });
    expect(await code(site.token, "DELETE", site.at + "/site/data-copies/posts")).toBe("not_found");
    expect((await site.ask("GET", site.at + "/records")).records).toHaveLength(2);
    expect((await getDataStore().get(site.id, "votes/x"))!.data).toEqual({ up: 1 });
  });
});
