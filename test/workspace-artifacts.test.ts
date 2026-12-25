import { expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { INIT_TENANT } from "@/lib/rbac";
import { draft, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { administers, brief, made, send, serverAdmins, token, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();
const address = (tenant = INIT_TENANT) => `/api/v1/tenants/${tenant}/artifacts`;
type Found = { artifacts: { slug: string; title: string }[]; nextCursor: string | null };
const find = async (headers: Headers, query = ""): Promise<Found> => made("GET", address() + "?" + query, headers);
const titles = ({ artifacts }: Found) => artifacts.map(({ title }) => title);

/** Ada administers the workspace, and Ben owns private artifacts in it, whose titles carry a word of their own. */
async function start(...names: string[]) {
  const [ada, ben] = [await member(), await member()], word = ben.id.replace(/\W/g, "");
  await administers(ada);
  const slugs: string[] = [];
  for (const [age, name] of names.entries()) {
    const { slug } = await made("POST", "/api/v1/artifacts", ben.headers, { ...draft, title: `${name} ${word}` });
    await made("PUT", `/api/v1/artifacts/${slug}/sharing`, ben.headers, { visibility: "private" });
    await rbacQuery("UPDATE sites SET created_at=$1 WHERE slug=$2", [1000 - age, slug]);
    slugs.push(slug);
  }
  return { ada, ben, word, slugs, headers: (await token(ada, "workspaces")).headers };
}

it("finds a private artifact by title or slug, also one that is taken down, and opens none", async () => {
  const { ada, ben, word, slugs: [maps, down, gone, away], headers } = await start("Maps", "100% down", "Gone", "Away");
  await rbacQuery("UPDATE sites SET taken_down_at=5 WHERE slug=$1", [down]);
  await rbacQuery("UPDATE sites SET deleted_at=5 WHERE slug=$1", [gone]);
  await rbacQuery("INSERT INTO tenants (id, name) VALUES ('studio', 'Studio') ON CONFLICT DO NOTHING");
  await rbacQuery("UPDATE sites SET tenant_id='studio' WHERE slug=$1", [away]);
  for (const who of [headers, ada.headers]) {
    expect(await find(who, "q=" + word.toUpperCase())).toEqual({ nextCursor: null, artifacts: [
      { id: expect.any(String), slug: maps, title: "Maps " + word, owner_id: ben.id, taken_down_at: null },
      { id: expect.any(String), slug: down, title: "100% down " + word, owner_id: ben.id, taken_down_at: 5 },
    ] });
    expect(titles(await find(who, "q=" + maps))).toEqual(["Maps " + word]);
  }
  expect(titles(await find(headers, "q=" + encodeURIComponent("0% down " + word)))).toHaveLength(1);
  expect(titles(await find(headers, "q=" + encodeURIComponent("%" + word)))).toEqual([]);
  expect((await send("GET", "/api/v1/artifacts/" + maps, headers)).status).toBe(404);
});

it("gives 50 at once, each of them once", async () => {
  const { word, slugs: [first], headers } = await start("Page");
  const [row] = await rbacQuery("SELECT * FROM sites WHERE slug=$1", [first]), columns = Object.keys(row);
  for (let n = 1; n <= 50; n++) {
    const copy = { ...row, id: `${row.id}-${n}`, slug: `${first}-${n}` } as Record<string, unknown>;
    await rbacQuery(`INSERT INTO sites (${columns.join()}) VALUES (${columns.map((_, i) => "$" + (i + 1)).join()})`, columns.map(name => copy[name]) as never);
  }
  const one = await find(headers, "q=" + word), two = await find(headers, `q=${word}&cursor=${one.nextCursor}`);
  expect([one.artifacts.length, two.artifacts.length, two.nextCursor]).toEqual([50, 1, null]);
  expect(new Set([...one.artifacts, ...two.artifacts].map(({ slug }) => slug)).size).toBe(51);
  expect((await send("GET", address() + "?cursor=-1", headers)).status).toBe(400);
});

it("is for administrators of this workspace and of the server", async () => {
  const { ada, ben, headers } = await start(), use = async (who: Member, scopes: string | null, path = address()) => brief(await send("GET", path, (await token(who, scopes)).headers));
  for (const scopes of [null, "sign-ins", "artifacts"]) expect(await use(ada, scopes), String(scopes)).toEqual([403, "insufficient_scope"]);
  expect(await use(ben, "workspaces")).toEqual([403, "role_required"]);
  expect((await send("GET", address(), ben.headers)).status).toBe(403);
  expect((await send("GET", address())).status).toBe(403);
  await rbacQuery("INSERT INTO tenants (id, name) VALUES ('studio', 'Studio') ON CONFLICT DO NOTHING");
  expect((await send("GET", address("studio"), headers)).status).toBe(403);
  serverAdmins(ben);
  expect((await send("GET", address("studio"), (await token(ben, "admin")).headers)).status).toBe(200);
});
