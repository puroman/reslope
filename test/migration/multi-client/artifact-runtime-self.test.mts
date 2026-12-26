import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const html = `<!doctype html><title>Page title</title><script>
window.capabilities = Promise.all(["artifact", "self", "permissions"].map(name => reslope.use(name)));
window.publish = async input => (await window.capabilities)[0].publish(input).catch(error => error.code);
</script>`;
const files = [
  { path: "index.html", content: html },
  { path: "data.txt", content: "before" },
  { path: "keep.txt", content: "keep" },
];
const digest = (value: any) => createHash("sha256").update(value).digest("hex");

for (const mount of ["", "/migration"]) {
  test("Reader self-publishing applies one guarded edit at " + (mount || "/"), {
    timeout: 120_000, skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL),
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const visitor = await (await signedOutContext(browser, publicUrl)).newPage();
    const ownerButton = 'button[name="account"][value="owner"]';
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await owner.waitForSelector(ownerButton);
    await Promise.all([owner.waitForNavigation(), owner.click(ownerButton)]);

    async function request(path: string, method = "GET", body: any) {
      return owner.evaluate(async ({ url, method, body }) => {
        const response = await fetch(url, {
          method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        });
        return [response.status, response.status === 204 ? null : await response.json()];
      }, { url: publicUrl + path, method, body });
    }
    async function ok(path: string, method?: any, body?: any) {
      const [status, result] = await request(path, method, body);
      assert.ok(status >= 200 && status < 300, JSON.stringify({ path, status, result }));
      return result;
    }
    async function render(page: Page, path: string) {
      await openPage(page, publicUrl + path);
      const iframe = await page.waitForSelector("iframe.fs-frame");
      assert.deepEqual(await iframe!.evaluate((el: any) => [el.contentDocument, el.sandbox.contains("allow-same-origin")]), [null, false]);
      const frame = await iframe!.contentFrame();
      await frame!.waitForFunction(() => Boolean(window.capabilities));
      return frame;
    }

    const site = await ok("/api/v1/artifacts", "POST", {
      mode: "folder", files, title: "Published title", capabilities: { self: {} },
    });
    assert.equal(site.kind, "folder");
    await ok("/api/v1/publications", "POST", { slug: site.slug, visibility: "public" });
    const route = "/s/" + site.slug;
    const api = "/api/v1/artifacts/" + site.slug;
    const state = () => ok(api);
    const publish = (frame: Frame, input: any) => frame.evaluate((input: any) => window.publish(input), input);
    const pushShare = (attrs: any) => ok(api + "/shares", "POST", { policy: "public", ...attrs });

    const ownerCookies = await owner.browserContext().cookies();
    const rejected = await fetch(publicUrl + api + "/data/runtime/publish?version_id=" + site.versionId, {
      method: "POST", headers: {
        origin: "null", "content-type": "application/json",
        cookie: ownerCookies.map(({ name, value }) => name + "=" + value).join("; "),
      }, body: JSON.stringify(html),
    });
    assert.equal(rejected.status, 404);
    await rejected.body!.cancel();

    const signedOut = await render(visitor, route);
    assert.equal(await publish(signedOut!, html), "not_writer");
    const [view, pin, revoked] = await Promise.all([
      pushShare({ mode: "view" }),
      pushShare({ mode: "comment", versionId: site.versionId }),
      pushShare({ mode: "edit" }),
    ]);
    for (const share of [view, pin]) {
      assert.equal(await publish((await render(owner, "/v/" + share.token))!, html), "not_writer");
    }
    const revokedFrame = await render(owner, "/v/" + revoked.token);
    assert.deepEqual(await revokedFrame!.evaluate(async () => (await window.capabilities)[0].metadata()), { title: "Published title" });
    await ok(api + "/shares/" + revoked.share.id, "DELETE");
    assert.equal(await publish(revokedFrame!, html), "not_writer");
    assert.equal(await revokedFrame!.evaluate(async () => (await window.capabilities)[0].metadata().catch((error: any) => error.code)), "unavailable");

    const frame = await render(owner, route);
    assert.deepEqual(await frame!.evaluate(async () => {
      const [self, alias, permissions] = await window.capabilities;
      return [self === alias, Object.isFrozen(self), await self.metadata(),
        await permissions.state(["self", "artifact", "db"]),
        await self.edit().catch((error: any) => error.code), await self.sync().catch((error: any) => error.code)];
    }), [true, true, { title: "Published title" }, { self: "granted", artifact: "granted" }, "unavailable", "unavailable"]);

    assert.equal(await publish(frame!, [
      { path: "index.html", content: html + "<p>must not appear</p>" },
      { path: "data.txt", content: "wrong", ifMatch: digest("wrong") },
    ]), "conflict");
    assert.equal(await publish(frame!, [{ path: "../escape", content: "invalid" }]), "invalid_argument");
    assert.equal((await state()).version.id, site.versionId);
    assert.equal((await ok(api + "/versions")).versions.length, 1);

    const second = await publish(frame!, [
      { path: "index.html", content: html + "<p id=updated>updated</p>", ifMatch: digest(html) },
      { path: "data.txt", content: "after", ifMatch: digest("before") },
    ]);
    assert.match(second.versionId, /^ver_/);
    assert.equal(await publish(frame!, html + "<p>stale</p>"), "conflict");
    assert.equal((await state()).version.id, second.versionId);
    const current = await render(owner, route);
    assert.equal(await current!.$eval("#updated", (el: any) => el.textContent), "updated");
    assert.equal((await ok(api + "?file=data.txt")).content, "after");
    assert.equal((await ok(api + "?file=keep.txt")).content, "keep");
    const third = await publish(current!, html + "<p>entry only</p>");
    assert.match(third.versionId, /^ver_/);
    assert.equal((await state()).version.fileCount, 3);
    assert.deepEqual((await state()).version.capabilities, { self: {} });
    const racing = await render(owner, route);
    const simultaneous = await Promise.all([publish(racing!, html + "A"), publish(racing!, html + "B")]);
    assert.equal(simultaneous.filter(result => result === "conflict").length, 1);
    assert.equal((await state()).version.id, simultaneous.find(result => result !== "conflict").versionId);

    // The obvious way for a page to save itself. Its next version has to be able to do the same again.
    let own = await render(owner, route);
    for (const round of [1, 2]) {
      const saved = await own!.evaluate(async round => {
        const line = document.createElement("p");
        line.textContent = "Round " + round;
        document.body.append(line);
        return window.publish("<!doctype html>" + document.documentElement.outerHTML);
      }, round);
      assert.match(saved.versionId ?? saved, /^ver_/);
      const { content } = await ok(api + "?file=index.html");
      assert.match(content, new RegExp("<p>Round " + round + "</p>"));
      assert.doesNotMatch(content, /data-artifact|data-theme|<base/);
      own = await render(owner, route);
    }

    const single = await ok("/api/v1/publications", "POST", {
      html, capabilities: { artifact: {} }, title: "Single file",
    });
    const editLink = await ok("/api/v1/artifacts/" + single.slug + "/shares", "POST", { mode: "edit", policy: "login" });
    const editorAccount = await (await signedOutContext(browser, publicUrl)).newPage();
    const editorButton = 'button[name="account"][value="team"]';
    await openPage(editorAccount, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await editorAccount.waitForSelector(editorButton);
    await Promise.all([editorAccount.waitForNavigation(), editorAccount.click(editorButton)]);
    const singleFrame = await render(editorAccount, "/v/" + editLink.token);
    const edited = await publish(singleFrame!, html + "<p>Single-file edit</p>");
    assert.match(edited.versionId, /^ver_/);
    const { versions } = await ok("/api/v1/artifacts/" + single.slug + "/versions?activity=1");
    const actor = versions.find((version: any) => version.id === edited.versionId).actor;
    assert.equal(actor.name, "Fixture Team Member");
    assert.equal(actor.own, false);

    const disabled = await ok("/api/v1/publications", "POST", {
      html, capabilities: { artifact: { publish: false } }, title: "Metadata only",
    });
    const disabledFrame = await render(owner, "/s/" + disabled.slug);
    assert.equal(await publish(disabledFrame!, html), "not_granted");
    assert.deepEqual(await disabledFrame!.evaluate(async () => (await window.capabilities)[0].metadata()), { title: "Metadata only" });
    await ok("/api/v1/publications", "POST", {
      slug: disabled.slug, expected_version: disabled.versionId, html, capabilities: {},
    });
    assert.equal(await disabledFrame!.evaluate(async () =>
      (await window.capabilities)[0].metadata().catch((error: any) => error.code)), "unavailable");
  });
}
