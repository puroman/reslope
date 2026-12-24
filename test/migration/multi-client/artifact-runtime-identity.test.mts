import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const html = `<!doctype html><title>Identity fixture</title><h1>Identity fixture</h1>
<script>
window.capabilities = Promise.all(["user", "permissions", "db"].map(name => window.reslope.use(name)));
window.readIdentity = async () => {
  const [user, permissions] = await window.capabilities;
  const id = await user.id();
  return {
    id, me: await user.me(), name: await user.name(), avatar: await user.avatarUrl(),
    email: await user.email(), owner: await user.isOwner(), editor: await user.canEdit(),
    profiles: await user.profiles([id, "missing", id]), search: await user.search("Fixture"),
    canRead: await user.can("read", "scores/one"), canWrite: await user.can("write", "scores/one"),
    state: await permissions.state(), request: await permissions.request(["db", "user", "room"]),
    room: await permissions.state("room"), db: await permissions.request("db"),
    manage: await permissions.manage().catch(error => error.code),
  };
};
</script>`;

for (const mount of ["", "/migration"]) {
  test("Reader gives live scoped identity and permission answers at " + (mount || "/"), {
    timeout: 120_000, skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL),
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, {
      guestSignIn: true,
    });
    const owner = await browser.newPage();
    const guestContext = await signedOutContext(browser, publicUrl);
    const anonymousContext = await signedOutContext(browser, publicUrl);
    const guest = await guestContext.newPage();
    const anonymous = await anonymousContext.newPage();
    const dialogs: any[] = [];
    for (const page of [owner, guest, anonymous]) page.on("dialog", dialog => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });

    async function signIn(page: Page, name: string) {
      await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
      const button = `button[name=account][value=${name}]`;
      await page.waitForSelector(button);
      await Promise.all([page.waitForNavigation(), page.click(button)]);
    }

    async function request(path: string, method: any, body?: any) {
      const result = await owner.evaluate(async ({ url, method, body }) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, data: await response.json() };
      }, { url: publicUrl + path, method, body });
      assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
      return result.data;
    }
    const publish = (body: any) => request("/api/v1/publications", "POST", body);

    async function render(page: Page, path: string) {
      await openPage(page, publicUrl + path);
      const element = await page.waitForSelector("iframe.fs-frame");
      assert.equal(await element!.evaluate((node: any) => node.contentDocument), null);
      const frame = await element!.contentFrame();
      await frame!.waitForFunction(() => typeof window.readIdentity === "function");
      return frame;
    }

    await signIn(owner, "owner");
    await signIn(guest, "guest");
    const rawViewerId = (await request("/api/v1/auth/me", "GET")).user.id;
    const roleOnly = await publish({ title: "Roles only", visibility: "private", html });
    const plain = await render(owner, "/s/" + roleOnly.slug);
    assert.equal(await plain!.evaluate(async () => (await window.capabilities)[2]), null);
    assert.deepEqual(await plain!.evaluate(() => window.readIdentity()), {
      id: null, me: null, name: "", avatar: "", email: "", owner: true, editor: true,
      profiles: null, search: null, canRead: false, canWrite: false,
      state: { user: "granted", permissions: "granted" }, request: { user: "granted" },
      room: "unavailable", db: "unavailable", manage: "unavailable",
    });
    const capabilities = { db: {}, user: { scopes: ["profile", "email"] } };
    const site = await publish({ title: "Scoped identity", visibility: "private", html, capabilities });
    const api = "/api/v1/artifacts/" + site.slug;
    const main = await render(owner, "/s/" + site.slug);
    const own = await main!.evaluate(() => window.readIdentity());
    assert.match(own.id, /^u_[\w-]{22}$/);
    assert.ok(!JSON.stringify(own).includes(rawViewerId));
    assert.deepEqual(own.me, { id: own.id, name: "Fixture Owner", avatarUrl: "", email: "owner@team.example.test" });
    assert.deepEqual(own.profiles, [own.me, null, own.me]);
    assert.deepEqual(own.search, [own.me]);
    assert.equal(own.canWrite, true);
    assert.equal(own.canRead, true);
    assert.deepEqual(own.state, { db: "granted", user: "granted", permissions: "granted" });

    const path = `data/users/${own.id}/settings`;
    await request(api + "/data/write", "POST", { action: "set", path, data: { color: "purple" } });
    const observed = await main!.evaluate(async (path: any) => {
      const [, , db] = await window.capabilities;
      return (await db.doc(path).get()).data();
    }, path);
    assert.deepEqual(observed, { color: "purple" });

    const pin = await request(api + "/shares", "POST", { policy: "public", mode: "view", versionId: site.versionId });
    const url = "/v/" + pin.token;
    const pinnedOwner = await render(owner, url);
    const pinnedGuest = await render(guest, url);
    const pinnedAnon = await render(anonymous, url);
    const restricted = await pinnedOwner!.evaluate(() => window.readIdentity());
    assert.equal(restricted.owner, false);
    assert.equal(restricted.editor, false);
    assert.equal(restricted.canWrite, false);
    assert.equal(restricted.canRead, true);
    assert.deepEqual(restricted.me, own.me);
    const guestIdentity = await pinnedGuest!.evaluate(() => window.readIdentity());
    assert.deepEqual(guestIdentity.me, { id: guestIdentity.id, name: "Fixture Guest", avatarUrl: "" });
    assert.equal(guestIdentity.email, "");
    assert.equal(guestIdentity.search, null);
    assert.equal(guestIdentity.profiles, null);
    assert.equal(guestIdentity.canWrite, false);
    const anonIdentity = await pinnedAnon!.evaluate(() => window.readIdentity());
    assert.equal(anonIdentity.id, null);
    assert.equal(anonIdentity.me, null);
    assert.equal(anonIdentity.search, null);
    assert.equal(anonIdentity.canRead, true);
    assert.equal(anonIdentity.canWrite, false);

    await pinnedOwner!.evaluate(() => { window.originalDocument = true; });
    const current = await publish({ slug: site.slug, expected_version: site.versionId, html, capabilities: { db: {}, user: {} } });
    assert.equal(await pinnedOwner!.evaluate(() => window.originalDocument), true);
    const narrowed = await pinnedOwner!.evaluate(() => window.readIdentity());
    assert.deepEqual(narrowed.me, { id: own.id });
    assert.equal(narrowed.name, "");
    assert.equal(narrowed.email, "");
    assert.equal(narrowed.profiles, null);
    assert.equal(narrowed.search, null);
    assert.equal(narrowed.db, "granted");
    await pinnedOwner!.evaluate(async () => {
      const [, , db] = await window.capabilities;
      db.doc("scores/live").onSnapshot(
        () => { window.subscription = "live"; },
        (error: any) => { window.subscription = error.code; },
      );
    });
    await pinnedOwner!.waitForFunction(() => window.subscription === "live");
    await publish({ slug: site.slug, expected_version: current.versionId, html, capabilities: { user: {} } });
    await pinnedOwner!.waitForFunction(() => window.subscription === "unavailable");
    const withoutData = await pinnedOwner!.evaluate(() => window.readIdentity());
    assert.equal(withoutData.id, own.id);
    assert.equal(withoutData.canRead, false);
    assert.deepEqual(withoutData.state, { user: "granted", permissions: "granted" });
    await request(api + "/shares/" + pin.share.id, "DELETE");
    const revoked = await pinnedOwner!.evaluate(() => window.readIdentity());
    assert.equal(revoked.id, null);
    assert.equal(revoked.canRead, false);
    assert.deepEqual(revoked.state, {});
    assert.deepEqual(dialogs, []);
  });
}
