import { randomUUID } from "node:crypto";
import { artifactStatusSchema } from "@reslope/contracts/artifact-status";
import { beforeEach, expect, it, vi } from "vitest";
import { ensureAnonId } from "@/lib/anon";
import { applyPublicationEffects } from "@/lib/application/publication-effects";
import { replyComment } from "@/lib/comments/service";
import { rbacQuery } from "@/lib/db";
import { runNextPackageJob } from "@/lib/package-jobs";
import { routes } from "../apps/api/src/http/listener";
import { configureLogin, operator, origin, personalToken, publication, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { expectFields } from "./fixtures/api-contract";
import { review } from "./fixtures/discussion-events";

workspace("console");
beforeEach(configureLogin);

const app = routes("", new AbortController().signal);
const send = (who: Credentials, method: string, path: string, data?: unknown) => app.request(request("/api/v1/" + path, who, method, data));
async function call(who: Credentials, method: string, path: string, data?: unknown, status = 200) {
  const response = await send(who, method, path, data);
  expect(response.status, method + " " + path).toBe(status);
  const answer = await response.json();
  if (status >= 400) expect(answer.error).toBeTypeOf("string");
  return answer;
}

it("shows the public directory to everyone and keeps unpublished work out of it", async () => {
  const { id, headers } = await signIn();
  const site = await publication({ ownerId: id, visibility: "public" });
  await publication({ ownerId: id });
  const path = "explore?q=field&sort=title&kind=single&page=8&pageSize=24";
  const page = await call({}, "GET", path), again = await call(headers, "GET", path);
  await rbacQuery("INSERT INTO site_thumbnails(site_id,version_id,status,updated_at) VALUES($1,$2,'ready',1)", [site.id, site.version]);
  await call(headers, "PUT", "artifacts/" + site.slug + "/description", { description: "A guide" });
  await call(headers, "PUT", "artifacts/" + site.slug + "/tags", { tags: ["maps"] });
  const more = await call({}, "GET", path + "&include_drafts=1&include_retired=1&tag=maps");
  expectFields("Browse public artifacts", [page, again, more]);
  for (const answer of [page, again, more]) {
    artifactStatusSchema.parse(answer.sites[0].status);
    expect(answer).toMatchObject({ total: 1, query: { page: 0, pageSize: 24 }, sites: [{ slug: site.slug }] });
  }
});

it("lists anonymous publications with the creating browser's cookie", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", "");
  const { anonId, cookie } = ensureAnonId(request("/"));
  const site = await publication({ anonOwnerId: anonId });
  const browser = { cookie: cookie!.split(";")[0] };
  const page = await call(browser, "GET", "anonymous-feed");
  expectFields("List artifacts published without an account", [page]);
  expect(page.owned).toMatchObject([{ slug: site.slug }]);
  artifactStatusSchema.parse(page.owned[0].status);
  expect((await call({}, "GET", "anonymous-feed")).owned).toHaveLength(0);
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  await call(browser, "GET", "anonymous-feed", undefined, 404);
});

it("finds workspace members by prefix and hides unverified addresses", async () => {
  const reader = await signIn(), token = await personalToken(reader.id);
  const one = await signIn("maple"), two = await signIn("maps", false);
  await rbacQuery("UPDATE users SET display_name=NULL WHERE id=$1", [one.id]);
  const path = "users/search?q=ma";
  const found = await call(token, "GET", path);
  expectFields("Find people", [found]);
  expect(found.users).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: one.id, email: one.email }), expect.objectContaining({ id: two.id, email: null }),
  ]));
  await call({}, "GET", path, undefined, 401);
  await call(token, "GET", "users/search?q=m", undefined, 400);
});

it("checks permissions and shows administrator actions to the owner", async () => {
  const { id, headers } = await signIn(), reader = await signIn();
  const { slug } = await publication({ ownerId: id, visibility: "public" });
  const path = "artifacts/" + slug, permissions = path + "/permissions", activity = path + "/admin-activity";
  const owner = await call(headers, "GET", permissions), publicView = await call({}, "GET", permissions);
  expectFields("Check your permissions", [owner, publicView]);
  expect([owner.permissions.canReadAudit, publicView.permissions.canReadAudit]).toEqual([true, false]);
  await call(reader.headers, "GET", activity, undefined, 403);
  await call(operator, "PATCH", "admin/" + path, { takenDown: true, reason: "Check" });
  await call(operator, "PATCH", "admin/" + path, { takenDown: false });
  const log = await call(await personalToken(id), "GET", activity);
  expectFields("Read administrator activity", [log]);
  expect(log.entries).toHaveLength(2);
  for (const suffix of ["permissions", "admin-activity"]) await call(headers, "GET", "artifacts/missing/" + suffix, undefined, 404);
});

it("streams a greeting and the current version when the reader shows an older one", async () => {
  const { id } = await signIn(), { slug, version } = await publication({ ownerId: id });
  const path = "artifacts/" + slug + "/events?version=old";
  await call({}, "GET", path, undefined, 404);
  const token = await personalToken(id);
  const link = await call(token, "POST", "artifacts/" + slug + "/shares", { policy: "public", versionId: version }, 201);
  await call({ "x-artifact-share": link.token }, "GET", path, undefined, 403);
  const stream = new Request(request("/api/v1/" + path, token), { signal: AbortSignal.timeout(15_000) });
  const response = await app.request(stream);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  try {
    let text = "";
    while (!text.includes("event: version\n") || !text.endsWith("\n\n")) {
      const part = await reader.read();
      if (part.done) break;
      text += decoder.decode(part.value, { stream: true });
    }
    const messages = Object.fromEntries([...text.matchAll(/event: (\w+)\ndata: (.+)/g)].map(([, name, data]) => [name, JSON.parse(data)]));
    expectFields("Watch for changes", [messages]);
    expect(messages).toMatchObject({ hello: { slug }, version: { slug, versionId: version } });
  } finally {
    await reader.cancel();
  }
});

it("counts a like only once and limits activity to signed-in readers on the main link", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id, visibility: "public" });
  const path = "artifacts/" + slug + "/likes", token = await personalToken(id);
  const anonymous = await call({ origin }, "PUT", path, { liked: true });
  const first = await call(token, "PUT", path, { liked: true }), again = await call(token, "PUT", path, { liked: true });
  const list = await call(headers, "GET", path + "?activity=1");
  const hidden = await call({}, "GET", path + "?activity=1");
  const link = await call(headers, "POST", "artifacts/" + slug + "/shares", { policy: "public" }, 201);
  const shared = await call({ ...headers, "x-artifact-share": link.token }, "GET", path + "?activity=1");
  const removed = await call(token, "PUT", path, { liked: false });
  expectFields("Read or change a like", [first, again, list, hidden, removed, anonymous]);
  expectFields("Recent likes", [list]);
  expect(hidden.activity).toBeUndefined();
  expect(shared.activity).toBeUndefined();
  expect([first.count, again.count, removed.count]).toEqual([2, 2, 1]);
  await call(token, "PUT", path, { liked: 1 }, 400);
  await call({}, "PUT", path, { liked: true }, 401);
});

it("gives a decision for each separate link and accepts a passcode for either kind of link", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const path = "artifacts/" + slug;
  const link = (policy: string) => call(headers, "POST", path + "/shares", { policy }, 201);
  const locked = await link("passcode"), login = await link("login"), people = await link("people");
  const main = path + "/main-sharing", share = "shares/" + locked.token;
  await call({}, "POST", main + "/unlock", {}, 404);
  await call({}, "POST", "shares/" + login.token + "/unlock", {}, 400);
  const policy = { audience: "passcode", comments: false };
  const saved = await call(headers, "PUT", main, { action: "custom", policy });
  const decisions = [
    await call({}, "GET", share), await call({}, "GET", "shares/" + login.token),
    await call((await signIn()).headers, "GET", "shares/" + people.token), await call({}, "GET", "shares/missing"),
  ];
  for (const [address, passcode] of [[main, saved.passcode], [share, locked.passcode]]) {
    const unlock = address + "/unlock";
    await call({}, "POST", unlock, {}, 400);
    await call({}, "POST", unlock, { passcode: "wrong" }, 403);
    const response = await send({}, "POST", unlock, { passcode });
    expect(response.status).toBe(200);
    expectFields("Unlock a link", [await response.json(), await call({}, "POST", unlock, { passcode })]);
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    const read = await call({ cookie }, "GET", address === main ? path + "/permissions" : share);
    if (address === share) {
      decisions.push(read);
      await call(headers, "PUT", path + "/description", { description: "A guide" });
      const described = await call({ cookie }, "GET", share);
      expectFields("Read through a separate link", [read, described]);
      artifactStatusSchema.parse(read.status);
      expect(read).toMatchObject({ kind: "read", slug });
    }
  }
  expectFields("Open a separate link", decisions);
});

it("opens a notification only in its recipient's browser and leaves it unread", async () => {
  const { editor, guest, slug, startDocument, invite } = await review();
  const browser = { cookie: editor.request().headers.get("cookie")! };
  const targets = [];
  for (const link of [undefined, await invite()]) {
    const thread = await startDocument(link?.scope);
    await replyComment(guest.request({ token: link?.token }), slug, thread, { body: "More contrast", clientRequestId: randomUUID() });
    const { items } = await call(browser, "GET", "notifications?unread=1");
    const path = "notifications/" + items.find((item: { threadId: string }) => item.threadId === thread).id;
    const target = await call(browser, "GET", path);
    expect(target.threadId).toBe(thread);
    targets.push(target);
    await call(await personalToken(editor.id), "GET", path, undefined, 401);
    await call({ cookie: guest.request().headers.get("cookie")! }, "GET", path, undefined, 404);
  }
  expectFields("Open a notification", targets);
  expect((await call(browser, "GET", "notifications?unread=1")).items).toHaveLength(2);
});

it("lists only the caller's unexpired jobs and their readable publication results", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
  const { id, headers } = await signIn(), token = await personalToken(id);
  const path = "uploads/jobs";
  const { versionId } = await call(headers, "POST", "uploads", { package: { source: "folder" }, title: "Menu" }, 201);
  const upload = "/api/v1/uploads/" + versionId;
  const file = new Request(origin + upload + "/files/index.html", { method: "PUT", headers, body: "<h1>Lunch</h1>" });
  expect((await app.request(file)).status).toBe(200);
  await call(headers, "POST", "uploads/" + versionId + "/commit?async=1", {}, 202);
  const queued = await call(token, "GET", path);
  await runNextPackageJob();
  const done = await call(token, "GET", path);
  expect(done.jobs[0].status).toBe("completed");
  const result = done.jobs[0].result;
  // A newer version prevented this publication from applying any of its metadata.
  const stale = await applyPublicationEffects(request("/", headers), { ...result, versionId: "older" },
    { tags: ["lunch"], preview: "auto", visibility: "public", description: "Menu" });
  await rbacQuery("UPDATE package_jobs SET result=$1 WHERE version_id=$2", [JSON.stringify(stale), versionId]);
  const partial = await call(token, "GET", path);
  await rbacQuery("UPDATE package_jobs SET state='failed',error='No space',target_slug=$1 WHERE version_id=$2", [result.slug, versionId]);
  const failed = await call(headers, "GET", path);
  expectFields("List submitted uploads", [queued, done, failed]);
  expectFields("Completed upload", [result, partial.jobs[0].result]);
  expect((await call((await signIn()).headers, "GET", path)).jobs).toHaveLength(0);
  await call({ ...headers, "x-reslope-account": "other" }, "GET", path, undefined, 409);
  await call({ authorization: "Bearer ahp_unknown" }, "GET", path, undefined, 401);
  await rbacQuery("UPDATE package_jobs SET expires_at=0 WHERE version_id=$1", [versionId]);
  expect((await call(headers, "GET", path)).jobs).toHaveLength(0);
});
