import assert from "node:assert/strict";
import test from "node:test";
import { feedAccounts } from "../../../apps/api/test/feed-fixture.mjs";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mjs";
import { submitPasscode } from "./share-flow.mjs";

const unsupported = [
  "artifact", "self", "downloads", "assets", "storage",
  "room", "sample", "files", "mcp", "desktop", "dictation", "tts", "unknown",
];
const html = `<!doctype html><title>Runtime access fixture</title>
<script>
  const native = window.reslope.use;
  window.alias = "claude" in window ? { keys: Object.keys(window.claude), sameUse: window.claude.use === native } : null;
  window.runtime = Promise.all(["db", "user", "permissions"].map(name => native(name)));
  window.withoutSupport = names => Promise.all(names.map(name => native(name)));
</script><h1>Runtime access fixture</h1>`;
const capabilities = {
  db: { rules: [{ path: "scores/hidden", read: "owner" }] },
  user: { scopes: ["profile", "email"] },
};
const sharedPath = "scores/open";
const options = {
  timeout: 120_000,
  skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL) && "Requires the disposable managed deployment",
};

async function signIn(page, publicUrl, mount, account) {
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  const button = `button[name=account][value=${account}]`;
  await page.waitForSelector(button);
  await Promise.all([page.waitForNavigation(), page.click(button)]);
}

async function json(page, url, method, body) {
  const result = await page.evaluate(async ({ url, method, body }) => {
    const response = await fetch(url, {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }, { url, method, body });
  assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
  return result.data;
}

async function frame(page) {
  const iframe = await page.waitForSelector("iframe.fs-frame");
  assert.deepEqual(await iframe.evaluate(el => [el.contentDocument, el.sandbox.contains("allow-same-origin")]),
    [null, false]);
  const child = await iframe.contentFrame();
  await child.waitForFunction(() => Boolean(window.runtime));
  return child;
}

async function publish(page, publicUrl, visibility) {
  const { slug, versionId } = await json(page, publicUrl + "/api/v1/publications", "POST", {
    title: "Runtime access fixture", visibility, html, capabilities,
  });
  return { slug, versionId, api: publicUrl + "/api/sites/" + slug, url: publicUrl + "/s/" + slug };
}

async function assertReadOnly(child, { privatePath, viewerId = null, ownPath = privatePath }) {
  const observed = await child.evaluate(async ({ privatePath, ownPath, sharedPath }) => {
    const [db, user, permissions] = await window.runtime;
    const [shared, hidden, missing, privateRow, ownRow, listed, queried] = await Promise.all([
      db.doc(sharedPath).get(), db.doc("scores/hidden").get(), db.doc("scores/missing").get(),
      db.doc(privatePath).get(), db.doc(ownPath).get(), db.collection("scores").get(),
      db.collection("scores").where("score", ">=", 1).orderBy("score").get(),
    ]);
    const denied = {};
    for (const path of new Set([sharedPath, privatePath, ownPath])) {
      const doc = db.doc(path);
      const collection = db.collection(path.slice(0, path.lastIndexOf("/")));
      const payload = { score: 99 };
      denied[path] = await Promise.all([
        doc.set(payload), doc.update(payload), doc.delete(), doc.acquire({ data: payload }), collection.add(payload),
      ].map(attempt => attempt.then(() => "committed", error => error.code)));
    }
    const identity = await user.id();
    return {
      alias: window.alias, identity,
      score: shared.data()?.score, hiddenLikeMissing: hidden.exists === missing.exists && hidden.data() === missing.data(),
      hiddenExists: hidden.exists, privateExists: privateRow.exists, ownExists: ownRow.exists,
      list: listed.docs.map(doc => doc.id), query: queried.docs.map(doc => doc.id),
      canRead: await user.can("read", sharedPath), canWrite: await user.can("write", sharedPath),
      canWriteOwn: await user.can("write", ownPath), owner: await user.isOwner(), editor: await user.canEdit(),
      grants: await permissions.request(["db", "user", "permissions", "unknown"]), denied,
    };
  }, { privatePath, ownPath, sharedPath });
  assert.deepEqual(observed, {
    alias: { keys: ["use"], sameUse: true }, identity: viewerId,
    score: 42, hiddenLikeMissing: true, hiddenExists: false, privateExists: false, ownExists: viewerId !== null,
    list: ["open"], query: ["open"], canRead: true, canWrite: false, canWriteOwn: false, owner: false, editor: false,
    grants: { db: "granted", user: "granted", permissions: "granted" },
    denied: Object.fromEntries([sharedPath, privatePath, ownPath].map(path => [path, Array(5).fill("not_granted")])),
  });
}

for (const mount of ["", "/migration"]) {
  test("Public, unlisted, passcode and named entries enforce visitor data ceilings at " + (mount || "/"), options, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const anonymousContext = await signedOutContext(browser, publicUrl);
    const anonymous = await anonymousContext.newPage();
    const namedContext = await signedOutContext(browser, publicUrl);
    const named = await namedContext.newPage();

    await signIn(owner, publicUrl, mount, "owner");
    await signIn(named, publicUrl, mount, "team");
    const publicSite = await publish(owner, publicUrl, "public");
    const unlistedSite = await publish(owner, publicUrl, "unlisted");
    const privateSite = await publish(owner, publicUrl, "private");
    await openPage(owner, publicSite.url);
    const ownerFrame = await frame(owner);
    const ownerId = await ownerFrame.evaluate(async () => (await window.runtime)[1].id());
    assert.match(ownerId, /^u_[\w-]{22}$/);
    const privatePath = `data/users/${ownerId}/settings`;
    const seed = (page, site, paths) => json(page, site.api + "/data/write", "POST", {
      action: "batch", writes: paths.map(path => ({ action: "set", path, data: { score: 42 } })),
    });
    for (const site of [publicSite, unlistedSite, privateSite]) {
      await seed(owner, site, [sharedPath, "scores/hidden", privatePath]);
    }

    await openPage(named, unlistedSite.url);
    const namedFrame = await frame(named);
    const namedId = await namedFrame.evaluate(async () => (await window.runtime)[1].id());
    assert.match(namedId, /^u_[\w-]{22}$/);
    assert.notEqual(namedId, ownerId);
    const ownPath = `data/users/${namedId}/settings`;
    await seed(named, unlistedSite, [ownPath]);

    const createShare = (site, policy) => json(owner, site.api + "/shares", "POST", { policy, mode: "view" });
    const publicLink = await createShare(privateSite, "public");
    const passcodeLink = await createShare(privateSite, "passcode");
    const namedLink = await createShare(unlistedSite, "people");
    await json(owner, unlistedSite.api + "/shares/" + namedLink.share.id, "PATCH", {
      grants: [{ email: feedAccounts.team.email }],
    });
    const mainPasscode = await json(owner, privateSite.api + "/main-sharing", "PUT", {
      action: "custom", policy: { audience: "passcode", comments: true },
    });

    const writes = [];
    for (const page of [anonymous, named]) page.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/data/write")) writes.push(request.url());
    });
    for (const url of [publicSite.url, unlistedSite.url, publicLink.url]) {
      await openPage(anonymous, url);
      await assertReadOnly(await frame(anonymous), { privatePath });
    }
    for (const [url, code] of [[privateSite.url, mainPasscode.passcode], [passcodeLink.url, passcodeLink.passcode]]) {
      assert.ok(code);
      await openPage(anonymous, url);
      await anonymous.waitForSelector('input[name="passcode"]');
      assert.equal(await anonymous.$("iframe.fs-frame"), null);
      await submitPasscode(anonymous, code);
      await assertReadOnly(await frame(anonymous), { privatePath });
    }
    assert.ok(!(await anonymousContext.cookies()).some(cookie => cookie.name === "reslope_session"));

    const challenge = await anonymous.goto(namedLink.url, { waitUntil: "domcontentloaded" });
    assert.ok([200, 403].includes(challenge.status()));
    assert.equal(await anonymous.$("iframe.fs-frame"), null);
    await openPage(named, namedLink.url);
    await assertReadOnly(await frame(named), { privatePath, viewerId: namedId, ownPath });
    assert.deepEqual(writes, [], "read-only SDK calls must issue no write requests");

    const mutations = [
      { action: "set", path: sharedPath, data: { score: 99 } },
      { action: "update", path: sharedPath, data: { score: 99 } },
      { action: "delete", path: sharedPath },
      { action: "str_replace", path: sharedPath, data: { field: "color", old: "blue", new: "red" } },
      { action: "acquire", path: sharedPath },
      { action: "batch", writes: [{ action: "set", path: privatePath, data: { score: 99 } }] },
    ];
    for (const mutation of mutations) {
      const response = await fetch(publicSite.api + "/data/write", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mutation),
      });
      assert.equal(response.status, 400, mutation.action);
      assert.equal((await response.json()).error, "Data write is not allowed.");
    }

    for (const [site, generation] of [[publicSite, 1], [unlistedSite, 2], [privateSite, 1]]) {
      const description = await json(owner, site.api + "/data", "GET");
      assert.equal(description.generation, generation, "no rejected operation can commit a data generation");
      assert.equal(description.limits.max_bytes, 25 * 1024 * 1024);
    }
  });

  test("Anonymous read limits share an IP bucket across routes and artifacts at " + (mount || "/"), options, async t => {
    const burst = 10;
    const { api, browser, publicUrl } = await startClientHarness(t, mount, {
      rateLimitBurst: burst,
    });
    const owner = await browser.newPage();
    await signIn(owner, publicUrl, mount, "owner");
    const first = await publish(owner, publicUrl, "public");
    const second = await publish(owner, publicUrl, "public");
    const context = await signedOutContext(browser, publicUrl);
    const page = await context.newPage();
    await openPage(page, first.url);
    const child = await frame(page);
    const read = () => child.evaluate(async path => {
      const [db] = await window.runtime;
      return db.doc(path).get().then(snapshot => snapshot.exists, error => error.code);
    }, sharedPath);
    assert.equal(await read(), false);
    assert.deepEqual(await child.evaluate(() => window.alias), { keys: ["use"], sameUse: true });
    assert.deepEqual(await child.evaluate(names => window.withoutSupport(names), unsupported), unsupported.map(() => null));

    async function apiRead(site, ip, method) {
      return fetch(api.base + "/api/sites/" + site.slug + "/data" + (method === "GET" ? "" : "/read"), {
        method,
        headers: { "x-real-ip": ip, "content-type": "application/json" },
        ...(method === "POST" && { body: JSON.stringify({ action: "get", path: sharedPath }) }),
      });
    }
    let limited = false;
    for (let attempt = 0; attempt <= burst; attempt++) {
      const response = await apiRead(first, "127.0.0.1", attempt % 2 === 0 ? "GET" : "POST");
      const body = await response.json();
      if (response.status === 429) {
        assert.equal(body.code, "resource_exhausted");
        limited = true;
        break;
      }
      assert.equal(response.status, 200);
    }
    assert.equal(limited, true);
    assert.equal(await read(), "resource_exhausted");
    for (const method of ["GET", "POST"]) {
      const sameIp = await apiRead(second, "127.0.0.1", method);
      assert.equal(sameIp.status, 429);
      assert.equal((await sameIp.json()).code, "resource_exhausted");
      const anotherIp = await apiRead(second, "192.0.2.2", method);
      assert.equal(anotherIp.status, 200);
      await anotherIp.json();
    }
  });
}
