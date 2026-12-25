import assert from "node:assert/strict";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";

const readable = ["/admin/overview", "/admin/users", "/admin/artifacts", "/admin/settings", "/admin/log", "/admin/preview-key", "/admin/tag-groups"];

for (const mount of ["", "/migration"]) {
  test("What only an administrator of the server may do at " + (mount || "/"), {timeout:120000}, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated operator and member identities");
    const { browser, publicUrl, database, operatorToken } = await startClientHarness(t, mount, {seedFeed:true, operatorFixture:true});
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    const login = async (who: string) => {
      await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({return_to:mount + "/"}));
      await Promise.all([page.waitForNavigation(), page.click('button[name=account][value="' + who + '"]')]);
    };
    /** Asks with the session of the person who is signed in on the page. */
    const api = (path: string, method = "GET", body?: object) => page.evaluate(async (url, method, body) => {
      const response = await fetch(url, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json().catch(() => null) };
    }, publicUrl + "/api/v1" + path, method, body);
    const siteOf = async (title: string) => (await database.pool.query("SELECT slug FROM sites WHERE title=$1", [title])).rows[0].slug;
    const release = "/admin/artifacts/" + await siteOf("Public release");
    async function gate() {
      for (const path of readable) assert.equal((await api(path)).status, 401, path);
      for (const [path, method, body] of [[release + "/owner", "POST", { email: "member@team.example.test" }], [release, "PATCH", { takenDown: true, reason: "No right to" }],
        ["/admin/preview-key", "POST", { revision: "1" }]] as const) assert.equal((await api(path, method, body)).status, 401, method + " " + path);
    }
    await openPage(page, publicUrl + "/for-agents");
    await gate();
    await login("collaborator");
    await gate();
    for (const path of readable) assert.equal((await fetch(publicUrl + "/api/v1" + path, { headers: { authorization: "Bearer " + operatorToken } })).status, 200, path);
    await login("owner");
    for (const path of readable) assert.equal((await api(path)).status, 200, path);

    await database.pool.query("UPDATE sites SET owner_id=NULL WHERE title='Public release'");
    assert.equal((await api(release + "/owner", "POST", { email: "member@team.example.test" })).status, 200);
    const { rows } = await database.pool.query("SELECT u.email FROM sites s JOIN users u ON u.id=s.owner_id WHERE s.title='Public release'");
    assert.deepEqual(rows, [{ email: "member@team.example.test" }]);
    for (const state of ["taken_down", "deleted"]) {
      const listed = await api("/admin/artifacts?state=" + state);
      assert.deepEqual([listed.status, listed.body.sites], [200, []], state);
    }
    assert.deepEqual((await api("/admin/artifacts?q=Owned%2001")).body.sites.map((site: { title: string }) => site.title), ["Owned 01"]);

    const { slug } = (await api("/publications", "POST", { title: "Before rotation", visibility: "private", html: "<h1>Private</h1>" })).body;
    const frame = async () => {
      await openPage(page, publicUrl + "/s/" + slug);
      return (await (await page.waitForSelector("main iframe[src]"))!.contentFrame())!.waitForSelector("h1").then(h1 => h1!.evaluate(() => document.baseURI));
    };
    const issued = await frame();
    assert.equal((await fetch(issued)).status, 200);
    const { revision } = (await api("/admin/preview-key")).body;
    assert.equal((await fetch(issued)).status, 200, "reading the key changes nothing");
    assert.equal((await api("/admin/preview-key", "POST", { revision })).status, 200);
    assert.equal((await fetch(issued)).status, 404);
    assert.equal((await fetch(await frame())).status, 200);

    // A system workspace disabled by an earlier installation must have a way back, and must not be disabled again.
    const disabled = async () => (await database.pool.query("SELECT disabled_at FROM tenants WHERE id='init'")).rows[0].disabled_at;
    await database.pool.query("UPDATE tenants SET disabled_at=1 WHERE id='init'");
    assert.equal((await api("/tenants/init", "PATCH", { disabled: false })).status, 200);
    assert.equal(await disabled(), null);
    assert.equal((await api("/tenants/init", "PATCH", { disabled: true })).status, 400);
    assert.equal(await disabled(), null);
  });
}
