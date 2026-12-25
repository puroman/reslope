import { readFile } from "node:fs/promises";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { beforeEach, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { routes } from "../apps/api/src/http/listener";
import contract from "../packages/contracts/routes/directory.json";
import { artifactStatusSchema } from "@reslope/contracts/artifact-status";
import { configureLogin, publication, request, signIn, workspace } from "./fixtures/administration";
import { z } from "zod";

/**
 * What apps on phones and computers read of somebody's library. They meet servers of other releases and cannot be updated at once,
 * so the table in docs/API.md is a promise: a field that is missing, renamed or of another type fails here. New fields pass.
 */
workspace("directory");
beforeEach(configureLogin);

const app = routes("", new AbortController().signal);
type Person = Awaited<ReturnType<typeof signIn>>;
const send = (person: Person, path: string, method = "GET", data?: unknown) => app.request(request(path, person.headers, method, data));
async function read(person: Person, path: string, method = "GET", data?: unknown) {
  const response = await send(person, path, method, data);
  expect(response.status, method + " " + path).toBe(200);
  return response.json();
}
const feed = (person: Person, query = "") => read(person, "/api/v1/feed?controls=cards&pageSize=24" + query);
const slugs = (rows: { slug: string }[]) => rows.map(({ slug }) => slug);

/** A library with everything the table can say. */
async function library() {
  const ada = await signIn("ada"), ben = await signIn("ben");
  const own = (title: string) => publication({ ownerId: ada.id, tenantId: "init", title });
  const official = await own("Official"), latest = await own("Latest"), draft = await own("Draft"), retired = await own("Retired"), replaced = await own("Replaced");
  const theirs = await publication({ ownerId: ben.id, tenantId: "init", title: "Shared" }), open = await publication({ ownerId: ben.id, title: "Open", visibility: "public" });
  const nameless = await publication({ title: "Nameless", visibility: "public" });
  await rbacQuery("UPDATE sites SET kind='folder' WHERE id=$1", [latest.id]);
  await rbacQuery("UPDATE sites SET kind='document' WHERE id=$1", [draft.id]);
  await rbacQuery("INSERT INTO site_thumbnails(site_id,version_id,status,updated_at) VALUES($1,$2,'ready',1)", [official.id, official.version]);
  await read(ada, `/api/v1/artifacts/${official.slug}/official`, "PUT", { versionId: official.version });
  const lifecycle = (slug: string, change: object) => read(ada, `/api/v1/artifacts/${slug}/lifecycle`, "PUT", { expectedRevision: 0, ...change });
  await lifecycle(draft.slug, { state: "active", draft: true });
  await lifecycle(retired.slug, { state: "retired" });
  await lifecycle(replaced.slug, { state: "superseded", replacementSlug: latest.slug });
  await rbacQuery("UPDATE sites SET taken_down_at=$2 WHERE id=$1", [draft.id, Date.now()]);
  const grant = { resource: { type: "site", id: theirs.id }, subject: { type: "user", id: ada.id }, roleId: "viewer" };
  await read(ben, "/api/v1/authorization/bindings", "POST", grant);
  for (const { slug } of [open, nameless, official]) await read(ada, "/api/v1/me/pins/" + slug, "PUT");
  return { ada, ben, official, latest, theirs, open, nameless };
}

const section = async () => (await readFile(new URL("../docs/API.md", import.meta.url), "utf8")).split("\n## ").find(part => part.startsWith("Show a person's library\n"))!;
const rows = async () => [...(await section()).matchAll(/^\| `([^`]+)` \| ([^|]+) \| [^|]+ \|$/gm)].map(([, field, types]) => [field, types.split(" or ").sort()] as const);

/** Every value at a path like `sites[].status.official`. A field that is not there gives undefined, unless what holds it is null. */
function values(at: unknown, [step, ...rest]: string[]): unknown[] {
  if (step === undefined) return [at];
  if (at === null || at === undefined) return [];
  if (step === "<slug>") return Object.values(at).flatMap(value => values(value, rest));
  const value = (at as Record<string, unknown>)[step.replace("[]", "")];
  return step.endsWith("[]") ? (value as unknown[]).flatMap(item => values(item, rest)) : values(value, rest);
}
const typeOf = (value: unknown) => value === undefined ? "missing" : value === null ? "null" : Number.isInteger(value) ? "integer" : typeof value;

it("answers with every documented field, with each of its types", async () => {
  const { ada } = await library();
  const nobody = await signIn("nobody");
  await rbacQuery("UPDATE users SET display_name=NULL WHERE id=$1", [nobody.id]);
  const answers = [await feed(ada, "&include_retired=1&include_drafts=1"), await feed(ada, "&scope=pinned"), await feed(nobody)];
  const promised = await rows();
  expect(promised.length).toBeGreaterThan(20);
  for (const [field, types] of promised) {
    const choices = types.every(type => type.startsWith('"'));
    const seen = answers.flatMap(answer => values(answer, field.split("."))).map(value => choices ? JSON.stringify(value) : typeOf(value));
    expect([...new Set(seen)].sort(), field).toEqual(types);
  }
  // What the person pinned has the same fields.
  for (const [field, types] of promised.filter(([field]) => field.startsWith("sites[]."))) {
    for (const value of values(answers[0], field.replace("sites", "pinnedSites").split("."))) expect(types, "pinned " + field).toContain(types[0].startsWith('"') ? JSON.stringify(value) : typeOf(value));
  }
  for (const answer of answers) expect(Object.keys(answer.cards).sort()).toEqual(slugs(answer.sites).sort());
  const { schemas } = contract, validator = new AjvJsonSchemaValidator();
  const all = { ...schemas, ArtifactStatus: z.toJSONSchema(artifactStatusSchema, { io: "input" }) };
  const check = validator.getValidator({ ...schemas.FeedPage, components: { schemas: all } } as never);
  for (const answer of answers) expect(check(answer)).toMatchObject({ valid: true });
  answers[0].added = answers[0].sites[0].added = answers[0].sites[0].status.added = 1;
  expect(check(answers[0]), "a new field").toMatchObject({ valid: true });
  delete answers[0].total;
  expect(check(answers[0]).valid, "a missing one").toBe(false);
});

it("gives each artifact once, newest first, and the last page again after the end", async () => {
  const ada = await signIn("ada"), all: string[] = [];
  for (let n = 0; n < 13; n++) {
    const { id, slug } = await publication({ ownerId: ada.id, title: "Page " + n });
    await rbacQuery("UPDATE sites SET updated_at=$2 WHERE id=$1", [id, 1000 + n]);
    all.unshift(slug);
  }
  const page = async (n: number) => read(ada, `/api/v1/feed?page=${n}&pageSize=12`);
  const [first, second, after] = [await page(0), await page(1), await page(2)];
  expect([...slugs(first.sites), ...slugs(second.sites)]).toEqual(all);
  expect([first.total, first.query.page, second.query.page, after.query.page]).toEqual([13, 0, 1, 1]);
  expect(slugs(after.sites)).toEqual(slugs(second.sites));
  expect(first.cards).toBeUndefined();
  expect(slugs((await read(ada, "/api/v1/feed?sort=title&q=page%201")).sites)).toEqual([all[11], all[2], all[1], all[0]]);
  // A search puts official versions first and retired artifacts last.
  await rbacQuery("UPDATE sites SET official_version_id=current_version_id WHERE slug=$1", [all[1]]);
  await rbacQuery("UPDATE sites SET lifecycle_state='retired' WHERE slug=$1", [all[0]]);
  expect(slugs((await read(ada, "/api/v1/feed?q=page%201")).sites)).toEqual([all[1], all[2], all[11], all[0]]);
});

it("leaves out drafts and retired artifacts of other people unless asked", async () => {
  const { ada, ben, theirs } = await library(), listed = async (query = "") => slugs((await feed(ada, query)).sites).includes(theirs.slug);
  const change = (revision: number, state: object) => read(ben, `/api/v1/artifacts/${theirs.slug}/lifecycle`, "PUT", { expectedRevision: revision, ...state });
  expect(await listed()).toBe(true);
  const { status } = await change(0, { state: "retired" });
  expect([await listed(), await listed("&q=shared"), await listed("&include_retired=1")]).toEqual([false, true, true]);
  await change(status.revision, { state: "active", draft: true });
  expect([await listed(), await listed("&q=shared"), await listed("&include_drafts=1")]).toEqual([false, false, true]);
});

it("lists folders, and gives the whole library for one that is gone", async () => {
  const { ada, latest } = await library();
  const { folder } = await (await send(ada, "/api/v1/me/folders", "POST", { name: "Maps" })).json();
  await read(ada, "/api/v1/me/folders/assignments", "PUT", { slug: latest.slug, folderId: folder.id });
  expect(await read(ada, "/api/v1/me/folders")).toMatchObject({ folders: [{ id: folder.id, name: "Maps" }], assign: { [latest.slug]: folder.id } });
  const inside = await feed(ada, "&folder=" + folder.id), whole = await feed(ada), gone = await feed(ada, "&folder=gone");
  expect([inside.query.folder, slugs(inside.sites), inside.total]).toEqual([folder.id, [latest.slug], 1]);
  expect(slugs((await feed(ada, "&folder=unfiled")).sites)).not.toContain(latest.slug);
  expect([gone.query.folder, slugs(gone.sites)]).toEqual(["all", slugs(whole.sites)]);
});

it("pins and unpins, also twice, but not what the person cannot open", async () => {
  const { ada, ben, official, latest, theirs, open, nameless } = await library();
  for (const pinned of [true, true, false, false]) {
    expect(await read(ada, "/api/v1/me/pins/" + latest.slug, pinned ? "PUT" : "DELETE")).toMatchObject({ pinned });
    const { sites, pinnedSites } = await feed(ada);
    expect(sites.find(({ slug }: { slug: string }) => slug === latest.slug).pinned).toBe(pinned);
    expect(slugs(pinnedSites).includes(latest.slug)).toBe(pinned);
  }
  expect((await send(ben, "/api/v1/me/pins/" + official.slug, "PUT")).status).toBe(404);
  expect((await read(ada, "/api/v1/me/pins")).slugs.sort()).toEqual([official.slug, open.slug, nameless.slug].sort());
  expect((await read(ada, "/api/v1/me/pins", "POST", { slugs: [theirs.slug] })).slugs).toHaveLength(4);
});
