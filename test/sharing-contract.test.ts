import { beforeEach, expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { recordSiteOpen } from "@/lib/db-shares";
import { routes } from "../apps/api/src/http/listener";
import { configureLogin, operator, personalToken, publication, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { expectFields } from "./fixtures/api-contract";

workspace("console");
beforeEach(configureLogin);

const app = routes("", new AbortController().signal);
const admin = { ...operator, "X-Management-Reason": "Check access" };
const preferences = "me/sharing/preferences", scopes = "me/sharing/scopes", move = "me/sharing/move", batch = "me/sharing/batch";
const open = { audience: "anyone", comments: true };
async function call(who: Credentials, method: string, path: string, data?: unknown, status = 200) {
  const response = await app.request(request("/api/v1/" + path, who, method, data));
  expect(response.status, method + " " + path).toBe(status);
  const answer = await response.json();
  if (status >= 400) expect(answer.error).toBeTypeOf("string");
  return answer;
}

async function confirm(who: Credentials, path: string, data: object) {
  const preview = await call(who, "POST", path, data);
  expect(preview.applied).toBeUndefined();
  const saved = await call(who, "POST", path, { ...data, confirmation: preview.confirmation });
  expect(saved.applied).toBe(true);
  return [preview, saved];
}

it("lists workspaces and lets a member choose and clear a default", async () => {
  const { id, headers } = await signIn(), token = await personalToken(id);
  const read = () => call(token, "GET", preferences);
  const home = await read();
  const tenantId = home.defaultTenant.id;
  const write = (policy: object | null) => call(headers, "PUT", preferences, { tenantId, policy });
  const own = await write(open), current = await call(token, "GET", preferences + "?tenantId=" + tenantId), reset = await write(null);
  expectFields("Choose a sharing default", [own, current, reset]);
  expectFields("Sharing policy", [own, current, reset].flatMap(answer => [answer.policy, answer.tenantPolicy]));
  expect(current).toMatchObject({ policy: open, inherited: false });
  expect(reset).toMatchObject({ policy: reset.tenantPolicy, inherited: true });
  await call(headers, "PUT", preferences, { tenantId, policy: { ...open, audience: "passcode" } }, 400);
  await call(headers, "GET", preferences + "?tenantId=absent", undefined, 404);
  await rbacQuery("INSERT INTO tenants(id,name,disabled_at) VALUES('closed','Closed',1)");
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES('closed',$1)", [id]);
  await rbacQuery("UPDATE users SET tenant_id='closed' WHERE id=$1", [id]);
  const closed = await read();
  expect(closed.tenants).not.toContainEqual(expect.objectContaining({ id: "closed" }));
  await rbacQuery("UPDATE users SET tenant_id=NULL WHERE id=$1", [id]);
  expectFields("List workspaces for sharing", [home, closed, await read()]);
});

it("previews folder changes and moves, then rejects a stale confirmation", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "example.org");
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const { folder } = await call(headers, "POST", "me/folders", { name: "Maps" }, 201);
  const folderId = folder.id, path = scopes + "?folderId=" + folderId;
  const start = { folderId, enabled: true, policy: open };
  const initial = await call(headers, "GET", scopes);
  // A lost ID must not share the whole library.
  await call(headers, "POST", scopes, { ...start, folderId: "" }, 400);
  const [preview, saved] = await confirm(headers, scopes, start);
  expect(saved.scope).toMatchObject({ enabled: false, revision: preview.scope.revision });
  expect(preview.requiresConfirmation).toBe(true);
  const filing = { folderId, slugs: [slug] };
  const into = await confirm(headers, move, filing);
  await call(headers, "POST", move, { ...filing, confirmation: into[0].confirmation }, 409);
  await call(headers, "POST", scopes, { ...start, confirmation: preview.confirmation }, 409);
  const shared = await call(headers, "GET", path);
  expectFields("Read folder or collection sharing", [initial, shared]);
  expectFields("Sharing policy", [initial.policy, shared.policy]);
  expect(shared).toMatchObject({ enabled: true, following: 1, policy: open });
  const change = { ...start, policy: { ...open, comments: false } };
  const [review, applied] = await confirm(headers, scopes, change);
  expect(review.requiresConfirmation).toBe(false);
  expect(review.scope.revision).toBe(shared.revision);
  expect((await call(headers, "GET", path)).revision).toBeGreaterThan(shared.revision);
  const out = await confirm(headers, move, { ...filing, folderId: null });
  const collection = await confirm(headers, scopes, { ...start, folderId: null });
  const changes = [preview, saved, review, applied, ...collection];
  expectFields("Change folder or collection sharing", changes);
  for (const answers of [changes, [...into, ...out]]) {
    expectFields("Preview a folder change or move", answers);
    expectFields("Sharing policy", answers.flatMap(answer => answer.items).flatMap(item => [item.before, item.after]));
  }
  await confirm(headers, scopes, { folderId, enabled: false, deleteFolder: true });
  await call(headers, "GET", path, undefined, 404);
});

it("shows the same main link state in a summary and a batch, and guards both steps of a batch", async () => {
  const { id, headers } = await signIn(), token = await personalToken(id);
  const { slug } = await publication({ ownerId: id }), other = await publication({ ownerId: id });
  const { folder } = await call(headers, "POST", "me/folders", { name: "Maps" }, 201);
  await confirm(headers, scopes, { folderId: folder.id, enabled: true, policy: open });
  await confirm(headers, move, { folderId: folder.id, slugs: [slug] });
  const summary = await call(token, "GET", `me/sharing/summary?slug=${slug}&slug=${other.slug}&slug=missing`);
  expectFields("Summarize sharing", [summary]);
  expect(Object.keys(summary.states).sort()).toEqual([slug, other.slug].sort());
  expect(summary.sharedFolders).toContain(folder.id);
  const data = { slugs: [slug, other.slug], changes: { audience: "anyone" } };
  const [preview, saved] = await confirm(token, batch, data);
  expectFields("Change several main links", [preview, saved]);
  expect(saved).toMatchObject({ updated: 1, unchanged: 1 });
  for (const states of [Object.values(summary.states), preview.items, saved.items]) {
    expectFields("Main link state", states);
    expectFields("Where sharing comes from", states);
    expectFields("Sharing policy", states.map((state: { policy: unknown }) => state.policy));
  }
  expectFields("Sharing policy", [...preview.items, ...saved.items].map(item => item.after));
  await call(token, "POST", batch, { ...data, expectedSnapshot: preview.snapshot }, 409);
  await call(token, "POST", batch, { ...data, confirmation: preview.confirmation }, 409);
  await call(token, "POST", batch, { ...data, slugs: [slug, slug] }, 400);
});

it("checks the main link and the choice to follow, also for an administrator", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const path = "artifacts/" + slug + "/main-sharing", managed = "admin/" + path;
  const before = await call(headers, "GET", path);
  const custom = { action: "custom", expectedRevision: before.revision, policy: { audience: "passcode", comments: false } };
  const locked = await call(headers, "PUT", path, custom);
  await call(headers, "PUT", path, custom, 409);
  const read = await call(admin, "GET", managed);
  expect(read.passcode).toBe(locked.passcode);
  const reset = await call(admin, "PUT", managed, { action: "reset-passcode", expectedRevision: read.revision });
  expect(reset.passcode).not.toBe(locked.passcode);
  const { folder } = await call(headers, "POST", "me/folders", { name: "Maps" }, 201);
  await confirm(headers, scopes, { folderId: folder.id, enabled: true, policy: open });
  await confirm(headers, move, { folderId: folder.id, slugs: [slug] });
  const current = await call(headers, "GET", path);
  const { policy, source, sourceId } = current.follow;
  const follow = { action: "follow", expectedRevision: current.revision, expectedFollow: { policy, source, sourceId } };
  await call(headers, "PUT", path, { ...follow, expectedFollow: { policy, source: "default", sourceId: null } }, 409);
  const followed = await call(headers, "PUT", path, follow);
  const stopped = await call(admin, "PUT", managed, { action: "stop", expectedRevision: followed.revision });
  expect(stopped.policy).toMatchObject({ audience: "private", comments: false });
  const anonymous = await publication({ anonOwnerId: "anon" });
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE id=$1", [anonymous.id]);
  const removed = await call(admin, "GET", "admin/artifacts/" + anonymous.slug + "/main-sharing");
  expectFields("Artifact details for administrators", [read, removed]);
  const reads = [before, read, current, removed];
  expectFields("Read the main link", reads);
  const links = [...reads, locked, reset, followed, stopped];
  expectFields("Manage the main link", links);
  expectFields("Main link state", links);
  const origins = [...links, ...reads.flatMap(answer => answer.follow ?? [])];
  expectFields("Where sharing comes from", origins);
  expectFields("Sharing policy", origins.map(item => item.policy));
});

it("changes the main discussion separately and stops following the default", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const path = "artifacts/" + slug + "/comment-settings";
  const answers = [await call(headers, "GET", path)];
  for (const mainPolicy of ["members", "off", "login"]) {
    const answer = await call(headers, "PATCH", path, { mainPolicy });
    expect(answer.mainPolicy).toBe(mainPolicy);
    answers.push(answer);
  }
  expectFields("Choose who may comment", answers);
  expect((await call(headers, "GET", "artifacts/" + slug + "/main-sharing")).source).toBe("manual");
  await call(headers, "GET", path + "?extra=1", undefined, 400);
  await call((await signIn()).headers, "GET", path, undefined, 404);
});

it("adds and removes invitations by id and email on both sets of addresses", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const links = "artifacts/" + slug + "/shares";
  const { share } = await call(headers, "POST", links, { policy: "people" }, 201);
  const path = links + "/" + share.id + "/grants", managed = "admin/" + path;
  const person = await signIn(), unverified = await signIn("reader", false);
  const pending = await call(headers, "POST", path, { email: "later@example.org" });
  const linked = await call(admin, "POST", managed, { email: person.email });
  const byId = await call(headers, "POST", path, { userId: unverified.id });
  expectFields("Invite someone to a separate link", [pending, linked, byId]);
  expect(linked.grant.userId).toBe(person.id);
  expect(pending.code).toBe("pending_email");
  const same = await call(headers, "DELETE", path + "?email=absent@example.org");
  const fewer = await call(admin, "DELETE", managed + "?userId=" + person.id);
  const last = await call(headers, "DELETE", path + "?email=later@example.org");
  expectFields("Remove an invitation", [same, fewer, last]);
  expectFields("Invited person", [pending.grant, linked.grant, byId.grant, ...same.grants, ...fewer.grants, ...last.grants]);
  expect(last.grants).toMatchObject([{ userId: unverified.id }]);
  expect((await call(headers, "POST", path, { userId: "unknown" }, 404)).code).toBe("user_not_found");
  await call(headers, "DELETE", path, undefined, 400);
});

it("limits the visit list separately from the audience counts", async () => {
  const { id, headers } = await signIn(), site = await publication({ ownerId: id }), reader = await signIn();
  const path = "artifacts/" + site.slug;
  const { share } = await call(headers, "POST", path + "/shares", { policy: "login" }, 201);
  const now = Date.now(), empty = await call(headers, "GET", path + "/views");
  const visit = { siteId: site.id, userId: id, shareId: null, anonId: null, ip: null, userAgent: null, viewedAt: now - 2 };
  await recordSiteOpen(visit, 0);
  await recordSiteOpen({ ...visit, userId: reader.id, shareId: share.id, viewedAt: now - 1 }, 0);
  await recordSiteOpen({ ...visit, userId: null, anonId: "browser", ip: "192.0.2.1", userAgent: "Browser", viewedAt: now }, 0);
  const all = await call(headers, "GET", path + "/views"), latest = await call(headers, "GET", path + "/views?limit=1");
  expectFields("List visits", [empty, all, latest]);
  expect(all.views).toHaveLength(3);
  expect(latest.views).toMatchObject([{ viewedAt: now }]);
  expect(latest.summary).toMatchObject({ opens: 2, uniqueViewers: 2, lastViewedAt: now });
  await call(reader.headers, "GET", path + "/views", undefined, 404);
});

it("lists only visible items and folders and retires the collection address", async () => {
  const { id, headers } = await signIn(), other = await signIn();
  const { slug } = await publication({ ownerId: id });
  const { folder } = await call(headers, "POST", "me/folders", { name: "Maps" }, 201);
  await confirm(headers, move, { folderId: folder.id, slugs: [slug] });
  const change = { folderId: null, enabled: true, policy: { ...open, audience: "private" } };
  await confirm(headers, scopes, change);
  const { url } = await call(headers, "GET", scopes), path = "collections/" + url.split("/").pop();
  const login = await call({}, "GET", path), empty = await call(other.headers, "GET", path);
  await confirm(headers, scopes, { ...change, policy: open });
  const hidden = await publication({ ownerId: id }), unfiled = await publication({ ownerId: id });
  await call(headers, "PUT", "artifacts/" + hidden.slug + "/main-sharing", { action: "custom", policy: change.policy });
  await rbacQuery("UPDATE users SET public_display_name=NULL WHERE id=$1", [id]);
  const visible = await call({}, "GET", path), owner = await call(headers, "GET", path);
  expectFields("Read a shared collection", [visible, owner]);
  expect(visible.items.map((item: { slug: string }) => item.slug).sort()).toEqual([slug, unfiled.slug].sort());
  expect(visible.folders).toMatchObject([{ id: folder.id, count: 1 }]);
  expect(owner.items).toContainEqual(expect.objectContaining({ slug: hidden.slug }));
  await confirm(headers, scopes, { folderId: null, enabled: false });
  const gone = await call(headers, "GET", path);
  expectFields("Open a collection address", [login, empty, visible, owner, gone]);
  expect([login.state, empty.state, visible.state, gone.state]).toEqual(["login", "empty", "ready", "unavailable"]);
  for (const answer of [login, empty, gone]) expect(answer.items).toEqual([]);
});

it("checks sign-in, origin, admin scope and the guest owner's limits", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const path = "artifacts/" + slug, token = await personalToken(id);
  const errors = [
    await call({}, "GET", scopes, undefined, 401),
    await call({ cookie: headers.cookie }, "POST", move, { slugs: [slug], folderId: null }, 403),
    await call(token, "GET", "admin/" + path + "/main-sharing", undefined, 403),
    await call(operator, "GET", "admin/" + path + "/main-sharing", undefined, 400),
    await call(headers, "POST", scopes, { enabled: true }, 400),
  ];
  expectFields("Sharing errors", errors);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  await call(headers, "PUT", path + "/main-sharing", { action: "custom", policy: open }, 403);
  await call(headers, "POST", path + "/shares", { policy: "login" }, 403);
  await call(headers, "POST", path + "/shares", { policy: "people" }, 201);
  const data = { slugs: [slug], changes: { audience: "anyone" } };
  const { confirmation } = await call(headers, "POST", batch, data);
  await call(headers, "POST", batch, { ...data, confirmation }, 403);
});
