import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { runDue } from "@/lib/site-records";
import { account, audited, call, grant, liveSite, notices, sitesOff, sitesOn, visitor, type Account } from "./fixtures/sites-api";

beforeEach(() => sitesOn());
afterEach(sitesOff);

const rules = JSON.stringify({ schemaVersion: 1, collections: { posts: { public: true, publicFields: ["slug", "title"], fields: { slug: { type: "slug", required: true }, title: { type: "string", required: true }, rank: { type: "number" } } } },
  routes: [{ path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug" }] });
const files = (home = "<h1>Home</h1>") => ({ "reslope.site.json": rules, "public/index.html": home, "templates/post.html": "<h1>{{ record.title }}</h1>" });
type Live = Awaited<ReturnType<typeof liveSite>>;
const code = async (token: string | Account, method: string, path: string, body?: unknown) => { const answer = await call(token, method, path, body); return answer.json?.code ?? answer.status; };
const create = async (site: Live, id: string, more: object = {}) => (await site.ask("POST", site.at + "/records/posts", { id, data: { slug: id, title: `Title of ${id}` }, ...more })).record.revision.id as string;
const reviewed = async (owner: Account) => {
  const site = await liveSite(owner, files());
  await call(site.managing, "PUT", site.at + "/site-policy", { require_review: true });
  const reviewer = (await grant(site.managing, { name: "Reviewer", scopes: ["sites:review"], artifacts: [site.slug] })).token;
  return { site, reviewer };
};

describe("a second approval", () => {
  it("lets only another credential or the owner approve the exact revision", async () => {
    const owner = await account(), { site, reviewer } = await reviewed(owner), first = await create(site, "first"), named = { collection: "posts", record: "first", revision: first };
    const publish = (revision: string, more = {}) => code(site.token, "POST", site.at + "/records/posts/first/publish", { revision, ...more });
    expect(await publish(first)).toBe("review_required");
    expect(await publish(first, { publishAt: new Date(Date.now() + 60_000).toISOString() })).toBe("review_required");

    const asked = await site.ask("POST", site.at + "/site-reviews/requests", { ...named, note: "Please check the title" });
    expect(asked.review).toMatchObject({ kind: "revision", revision: first, state: "waiting", note: "Please check the title" });
    expect((await site.ask("GET", site.at + "/records/posts/first")).record.state).toBe("review");
    expect((await notices(owner)).at(-1)).toContain("waits for an approval: Please check the title");
    expect((await call(reviewer, "GET", site.at + "/site-reviews?state=waiting")).json.reviews).toMatchObject([{ collection: "posts", record: "first", revision: first }]);

    const decide = { ...named, decision: "approve" };
    expect(await code(site.token, "POST", site.at + "/site-reviews", decide)).toBe("insufficient_scope");
    expect(await code(owner, "POST", site.at + "/site-reviews", decide)).toBe("management_credential_required");
    const both = (await grant(site.managing, { scopes: ["sites:write", "sites:review"], artifacts: [site.slug] })).token;
    const own = (await call(both, "POST", site.at + "/records/posts", { id: "own", data: { slug: "own", title: "Own" } })).json.record.revision.id;
    expect(await code(both, "POST", site.at + "/site-reviews", { collection: "posts", record: "own", revision: own, decision: "approve" })).toBe("own_work");

    expect((await call(reviewer, "POST", site.at + "/site-reviews", decide)).json.review).toMatchObject({ state: "approved" });
    // A later draft is another revision, and the approval is not for that one.
    const second = (await site.ask("PATCH", site.at + "/records/posts/first", { data: { title: "Changed" } })).record.revision.id;
    expect(await publish(second)).toBe("review_required");
    expect(await publish(first)).toBe(200);
    expect((await visitor()(site.host + "/blog/first")).text).toContain("Title of first");
    expect((await call(reviewer, "GET", `${site.at}/site-reviews/compare?collection=posts&record=first&revision=${second}`)).json)
      .toMatchObject({ live: { id: first }, proposed: { id: second }, changed: [{ field: "title", live: "Title of first", proposed: "Changed" }] });

    expect((await call(site.managing, "POST", site.at + "/site-reviews", { ...named, revision: second, decision: "approve", note: "Good" })).json.review).toMatchObject({ state: "approved", answer: "Good" });
    await call(reviewer, "POST", site.at + "/site-reviews", { ...named, revision: second, decision: "reject" });
    expect(await publish(second)).toBe("review_required");
    expect(await code(site.token, "POST", site.at + "/records/posts/first/unpublish", {})).toBe(200);
    expect((await audited("review_decide")).map(row => row.result)).toEqual(["denied", "denied", "denied", "done", "done", "done"]);
  });

  it("asks for it before a version is published, switched on or opened", async () => {
    const owner = await account(), { site, reviewer } = await reviewed(owner), { version } = await site.ask("POST", site.at + "/site/versions", { files: files("<h1>New home</h1>") });
    expect(await code(site.token, "POST", site.at + "/site/publish", { version })).toBe("review_required");
    expect(await code(site.token, "PUT", `/api/v1/artifacts/${site.slug}/official`, { versionId: version })).not.toBe(200);
    const compared = (await call(reviewer, "GET", `${site.at}/site-reviews/compare?version=${version}`)).json;
    expect(compared).toMatchObject({ live: site.version, proposed: version, added: [], removed: [], changed: ["public/index.html"], files: [{ path: "public/index.html", live: "<h1>Home</h1>", proposed: "<h1>New home</h1>" }] });
    expect(await code(reviewer, "POST", site.at + "/site-reviews", { version, decision: "approve" })).toBe(200);
    expect(await code(site.token, "POST", site.at + "/site/publish", { version })).toBe(200);
    expect((await visitor()(site.host + "/")).text).toContain("New home");
    await site.ask("POST", `${site.at}/hosts/${site.host}/disable`);
    await call(reviewer, "POST", site.at + "/site-reviews", { version, decision: "reject" });
    expect(await code(site.token, "POST", `${site.at}/hosts/${site.host}/enable`, { version })).toBe("review_required");
  });

  it("knows an app that is connected by all of its tokens, and refuses work whose author nobody knows", async () => {
    const owner = await account(), { site, reviewer } = await reviewed(owner), revision = await create(site, "one"), subject = { collection: "posts", record: "one", revision, decision: "approve" };
    await rbacQuery("UPDATE hosted_sites_grants SET connection_id='same' WHERE name IN ('Agent','Reviewer')");
    await rbacQuery(`INSERT INTO oauth_tokens (id,kind,grant_id,user_id,client_id,client_name,scope,resource,grant_created_at,created_at,expires_at,absolute_expires_at)
      SELECT 'same-token','refresh','same',user_id,'app','App','mcp','x',created_at,created_at,expires_at,expires_at FROM hosted_sites_grants WHERE name='Agent'`);
    const next = (await site.ask("PATCH", site.at + "/records/posts/one", { data: { title: "Two" } })).record.revision.id;
    expect(await code(reviewer, "POST", site.at + "/site-reviews", { ...subject, revision: next })).toBe("own_work");
    await rbacQuery("DELETE FROM hosted_sites_authors WHERE subject=$1", ["revision:" + revision]);
    expect(await code(reviewer, "POST", site.at + "/site-reviews", subject)).toBe("author_unknown");
    expect(await code(site.managing, "POST", site.at + "/site-reviews", subject)).toBe(200);
  });

  it("is left out when the policy is off, and a request can be taken back", async () => {
    const site = await liveSite(await account(), files()), revision = await create(site, "one"), named = { collection: "posts", record: "one", revision };
    await site.ask("POST", site.at + "/site-reviews/requests", named);
    expect((await site.ask("DELETE", site.at + "/site-reviews/requests", named)).review.state).toBe("cancelled");
    expect((await site.ask("GET", site.at + "/records/posts/one")).record.state).toBe("draft");
    expect(await code(site.token, "POST", site.at + "/records/posts/one/publish", { revision })).toBe(200);
    expect(await code(site.token, "POST", site.at + "/site-reviews/requests", { version: site.version, ...named })).toBe("invalid_input");
  });
});

it("keeps comments on fields and words, and the revision that settled them", async () => {
  const site = await liveSite(await account(), files()), reviewer = (await grant(site.managing, { scopes: ["sites:review"], artifacts: [site.slug] })).token, revision = await create(site, "one"), at = site.at + "/records/posts/one/comments";
  const { comment } = (await call(reviewer, "POST", at, { body: "Too plain", field: "title", quote: "Title of" })).json;
  expect(comment).toMatchObject({ field: "title", quote: "Title of", revision, resolvedAt: null });
  expect(await code(reviewer, "POST", at, { body: "x", field: "title", quote: "Not there" })).toBe("unknown_quote");
  expect(await code(reviewer, "POST", at, { body: "x", field: "rank" })).toBe("unknown_field");
  const answer = await site.ask("POST", at, { body: "Better now", replyTo: comment.id });
  expect(await code(site.token, "PATCH", `${site.at}/site/comments/${comment.id}`, { revision })).toBe("earlier_revision");
  const next = (await site.ask("PATCH", site.at + "/records/posts/one", { data: { title: "A fine title" } })).record.revision.id;
  await site.ask("PATCH", `${site.at}/site/comments/${comment.id}`, { revision: next });
  expect((await site.ask("GET", site.at + "/site/comments?record=one&state=resolved")).comments).toMatchObject([{ id: comment.id, addressedBy: next, answers: [{ id: answer.comment.id, body: "Better now" }] }]);
  expect((await site.ask("GET", site.at + "/site/comments?state=open")).comments).toEqual([]);
});

describe("taking back what a token did", () => {
  const recover = (site: Live, id: string, apply = false) => call(site.managing, "POST", `/api/v1/me/agent-grants/${id}/revoke-and-recover`, { apply });
  const grants = async (name: string) => String((await rbacQuery("SELECT id FROM hosted_sites_grants WHERE name=$1", [name]))[0].id);

  it("lists it first, then restores what was there before and switches off what the token switched on", async () => {
    const owner = await account(), site = await liveSite(owner, files(), "www.example.dev", { hostnames: ["www.example.dev", "beta.example.dev"] });
    await create(site, "old", { publish: true });
    const { token } = await grant(site.managing, { name: "Bad", scopes: ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox"], artifacts: [site.slug], hostnames: ["www.example.dev", "beta.example.dev"] });
    const bad = async (method: string, path: string, body?: unknown) => { const answer = await call(token, method, path, body); if (answer.status !== 200) throw new Error(answer.text); return answer.json; };
    await bad("PATCH", site.at + "/records/posts/old", { data: { title: "Defaced" }, publish: true });
    await bad("PATCH", site.at + "/records/posts/old", { data: { title: "Defaced twice" }, publish: true });
    await bad("POST", site.at + "/records/posts", { id: "spam", data: { slug: "spam", title: "Spam" }, publish: true });
    const { version } = await bad("POST", site.at + "/site/versions", { files: files("<h1>Defaced</h1>") });
    await bad("POST", site.at + "/site/publish", { version });
    await rbacQuery("INSERT INTO hosted_sites_domains(id,pattern,trust,challenge,added_at,verified_at) VALUES('beta','beta.example.dev','verified','x',1,1)");
    await bad("POST", site.at + "/hosts", { hostname: "beta.example.dev", enable: version });
    const planned = await bad("POST", site.at + "/records/posts", { id: "later", data: { slug: "later", title: "Later" }, publishAt: new Date(Date.now() + 60_000).toISOString() });
    expect(planned.plan.state).toBe("waiting");

    const id = await grants("Bad"), dry = await recover(site, id), open = visitor();
    const changes = [
      { artifact: site.slug, change: "switch_off", target: "beta.example.dev", before: version, after: null },
      { artifact: site.slug, change: "rollback_record", target: "posts/old" }, { artifact: site.slug, change: "unpublish_record", target: "posts/spam", after: null },
      { artifact: site.slug, change: "rollback_site", target: "version", before: version, after: site.version },
    ];
    expect(dry.json).toMatchObject({ applied: false, revoked: false, changes, conflicts: [] });
    expect((await open(site.host + "/")).text).toContain("Defaced");
    expect(await code(token, "GET", site.at + "/site")).toBe(200);

    expect((await recover(site, id, true)).json).toMatchObject({ applied: true, revoked: true, changes });
    expect((await open(site.host + "/")).text).toContain("<h1>Home</h1>");
    expect((await open(site.host + "/blog/old")).text).toContain("Title of old");
    expect((await open(site.host + "/blog/spam")).status).toBe(404);
    expect((await open("beta.example.dev/")).status).toBe(404);
    expect(await code(token, "GET", site.at + "/site")).toBe("invalid_token");
    await runDue(Date.now() + 120_000);
    expect((await open(site.host + "/blog/later")).status).toBe(404);
    expect((await recover(site, id, true)).json.changes).toEqual([]);
    expect((await notices(owner)).filter(text => text.includes("was taken back")).length).toBe(1);
  });

  it("leaves what somebody else changed later, and never opens again what was closed", async () => {
    const owner = await account(), site = await liveSite(owner, files());
    await create(site, "one", { publish: true });
    await create(site, "two", { publish: true });
    const { token } = await grant(site.managing, { name: "Bad", scopes: ["sites:write", "sites:publish", "sites:unsandbox"], artifacts: [site.slug], hostnames: [site.host] });
    await call(token, "PATCH", site.at + "/records/posts/one", { data: { title: "Defaced" }, publish: true });
    await site.ask("PATCH", site.at + "/records/posts/one", { data: { title: "Repaired" }, publish: true });
    await call(token, "POST", site.at + "/records/posts/two/unpublish", {});
    await call(token, "POST", `${site.at}/hosts/${site.host}/disable`);
    await call(token, "PUT", site.at + "/site/access", { audience: "private" });
    const answer = (await recover(site, await grants("Bad"), true)).json;
    expect(answer).toMatchObject({ changes: [], conflicts: [{ artifact: site.slug, target: "posts/one", reason: "changed_later" }] });
    expect(answer.actions.map((one: { action: string }) => one.action)).toEqual(expect.arrayContaining(["host_disable", "record_unpublish", "site_access"]));
    const now = await site.ask("GET", site.at + "/site");
    expect(now.site).toMatchObject({ access: "private", hosts: [{ state: "off" }] });
    expect((await site.ask("GET", site.at + "/records/posts/two")).record.published).toBe(false);
  });

  it("takes everything offline that only the token had published, and belongs to the owner alone", async () => {
    const site = await liveSite(await account(), files()), id = await grants("Agent");
    await create(site, "one", { publish: true });
    expect(await code(site.token, "POST", `/api/v1/me/agent-grants/${id}/revoke-and-recover`, { apply: true })).toBe("insufficient_scope");
    const answer = (await recover(site, id, true)).json;
    expect(answer.changes.map((step: { change: string }) => step.change)).toEqual(["switch_off", "close_link", "unpublish_record", "unpublish_site"]);
    const [row] = await rbacQuery("SELECT official_version_id,visibility FROM sites WHERE id=$1", [site.id]);
    expect(row).toMatchObject({ official_version_id: null, visibility: "private" });
  });
});
