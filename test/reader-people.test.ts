import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { member, separateAccounts, type Member } from "./fixtures/agent-account";
import { library, made, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();

const name = (who: Member, display: string | null, everybody: string | null) =>
  rbacQuery("UPDATE users SET display_name=$2, public_display_name=$3, avatar_url=$4 WHERE id=$1", [who.id, display, everybody, `https://faces.example.org/${who.id}.png`]);

/** Ada, who never gave a name, owns an artifact that anyone may open. Ben published a version of it. Eve is a colleague. */
async function start() {
  const [ada, ben, eve] = [await member(), await member(), await member()], { slug, versionId } = await library(ada.headers);
  await name(ben, "Ben Ortiz", null);
  await made("PUT", `/api/v1/artifacts/${slug}/sharing`, ada.headers, { visibility: "public" });
  const [{ id }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  await rbacQuery("INSERT INTO audit_log (id, site_id, version_id, action, editor_kind, actor_user_id, created_at) VALUES ($1, $2, $3, 'edit', 'web', $4, $5)",
    [createId("aud"), String(id), versionId, ben.id, Date.now()]);
  const reader = (headers?: Headers) => made("GET", `/api/v1/artifacts/${slug}?view=reader&controls=reader`, headers);
  const card = async (headers: Headers, scope = "public") => {
    const { sites, cards } = await made("GET", `/api/v1/feed?controls=cards&scope=${scope}`, headers);
    return { author: sites.find((site: { slug: string }) => site.slug === slug).authorName, people: cards[slug].participants };
  };
  return { ada, ben, eve, slug, siteId: String(id), versionId, reader, card };
}
const mailbox = (who: Member) => who.email.split("@")[0];
const names = (people: { name: string }[]) => people.map(person => person.name);
/** Moves the account out of the workspace of the artifact. */
const leaves = (who: Member) => rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [who.id]);

it("shows the people behind an artifact to their colleagues, without any part of an address", async () => {
  const { ada, eve, reader, card } = await start();
  for (const { headers } of [ada, eve]) {
    const page = await reader(headers), listed = await card(headers);
    expect(names(page.details.participants)).toEqual(["Member", "Ben Ortiz"]);
    expect(names(listed.people)).toEqual(["Member", "Ben Ortiz"]);
    expect(listed.author).toBeNull();
    expect(JSON.stringify([page, listed])).not.toContain(mailbox(ada));
  }
});

it("shows nobody to a visitor, a guest or an account of another workspace", async () => {
  const { ada, ben, eve, reader, card } = await start();
  await name(ada, "ada.login", "Ada Lind");
  const none = async (headers?: Headers) => {
    const page = await reader(headers);
    expect(page.details.participants).toEqual([]);
    for (const secret of ["Ben Ortiz", "ada.login", "faces.example.org", mailbox(ada), mailbox(ben)]) expect(JSON.stringify(page)).not.toContain(secret);
    expect(page.visit.authorName).toBe("Ada Lind");
  };
  await none();

  const stranger = await member();
  await leaves(stranger);
  await none(stranger.headers);
  expect(await card(stranger.headers)).toEqual({ author: "Ada Lind", people: [] });

  expect(await card(eve.headers)).toMatchObject({ author: "ada.login", people: [{ name: "ada.login" }, { name: "Ben Ortiz" }] });
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "studio.example.net");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  await none(eve.headers);
  expect(await card(eve.headers)).toEqual({ author: "Ada Lind", people: [] });
});

it("heads a shared collection with the name its owner has for everybody, or for colleagues", async () => {
  const { ada, eve } = await start(), token = "c".repeat(32);
  await rbacQuery(`INSERT INTO sharing_scopes (id, owner_id, token, audience, comments, updated_at) VALUES ($1, $2, $3, 'public', 0, $4)`,
    [createId("scope"), ada.id, token, Date.now()]);
  const owner = (headers?: Headers) => made("GET", "/api/v1/collections/" + token, headers);
  await name(ada, "ada.login", null);
  expect(await owner()).toMatchObject({ state: "ready", owner: null });
  expect(await owner(eve.headers)).toMatchObject({ state: "ready", owner: "ada.login" });
  // The workspace of the artifact counts, not the one that Ada publishes to by default.
  await rbacQuery("INSERT INTO tenants (id, name) VALUES ('elsewhere', 'Elsewhere')");
  await rbacQuery("INSERT INTO tenant_members (user_id, tenant_id) VALUES ($1, 'elsewhere')", [ada.id]);
  await rbacQuery("UPDATE users SET tenant_id='elsewhere' WHERE id=$1", [ada.id]);
  expect(await owner(eve.headers)).toMatchObject({ state: "ready", owner: "ada.login" });
  await leaves(eve);
  await rbacQuery("INSERT INTO tenant_members (user_id, tenant_id) VALUES ($1, 'elsewhere')", [eve.id]);
  expect(await owner(eve.headers)).toMatchObject({ state: "ready", owner: null });
  await upsertUser({ authProvider: "test", providerSubject: mailbox(ada), email: ada.email, emailVerified: true, displayName: "Ada Lind", publicDisplayName: "Ada Lind" });
  expect(await owner()).toMatchObject({ state: "ready", owner: "Ada Lind" });
});

it("names the people of a discussion, a like and a version by the same rule", async () => {
  const { ada, ben, eve, slug, siteId, versionId } = await start(), path = `/api/v1/artifacts/${slug}`;
  /** Ada and Ben both published this version. */
  const call = (everybody: string | null) => Promise.all([ada, ben].map(who => name(who, "login@mail.example.com", everybody)));
  await call(null);
  const { revision } = await made("GET", path + "/main-sharing", ada.headers);
  await made("PUT", path + "/main-sharing", ada.headers, { action: "custom", policy: { audience: "public", comments: true }, expectedRevision: revision });
  const write = async (body: string) => (await made("POST", path + "/comments", ben.headers, { scope: { siteId, versionId, entry: { kind: "main" } },
    clientRequestId: randomUUID(), body, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } })).thread;
  await write("Still open");
  const thread = await write("Mind the gap");
  await made("PATCH", `${path}/comments/${thread.id}/status`, ben.headers, { status: "resolved", expectedRevision: thread.revision });
  await made("PUT", path + "/likes", ben.headers, { liked: true });

  /** What each address answers. Likes and versions name people only to those who signed in. */
  const answers = (headers?: Headers) => Promise.all([`/comments/${thread.id}`, `/comments/${thread.id}/messages`, `/comments?versionId=${versionId}`,
    `/comments/overview?versionId=${versionId}`, ...headers ? ["/likes?activity=1", "/versions?activity=1"] : []].map(async rest => [rest, JSON.stringify(await made("GET", path + rest, headers))]));
  const naming = async (text: string, headers?: Headers) => (await answers(headers)).filter(([, answer]) => answer.includes(text)).length;
  expect(await naming("login@mail.example.com", eve.headers)).toBe(6);

  const stranger = await member();
  await leaves(stranger);
  expect([await naming("login@mail.example.com"), await naming("login@mail.example.com", stranger.headers)]).toEqual([0, 0]);
  await call("Ben Ortiz");
  expect([await naming("Ben Ortiz"), await naming("Ben Ortiz", stranger.headers)]).toEqual([4, 6]);
  expect([await naming("login@mail.example.com"), await naming("login@mail.example.com", stranger.headers)]).toEqual([0, 0]);
});
