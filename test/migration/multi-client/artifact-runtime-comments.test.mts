import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const html = `<!doctype html><title>Composer fixture</title><main><h1 id="target">Review this heading</h1></main>
<script>window.comments = window.reslope.use("comments");</script>`;
const composer = ".comment-composer[data-active]", editor = composer + ' [aria-label="Comment"]';
const close = 'button[aria-label="Close composer"]';

for (const mount of ["", "/migration"]) {
  test("Comment composer follows live declarations and discussion access at " + (mount || "/"), {
    timeout: 120_000, skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL),
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const anonymous = await (await signedOutContext(browser, publicUrl)).newPage();
    const dialogs: any[] = [];
    const writes: any[] = [];
    owner.on("dialog", dialog => { dialogs.push(dialog.type()); void dialog.dismiss(); });
    owner.on("request", request => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/comments"))
        writes.push(request.postData());
    });

    const ownerButton = 'button[name="account"][value="owner"]';
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await owner.waitForSelector(ownerButton);
    await Promise.all([owner.waitForNavigation(), owner.click(ownerButton)]);

    async function request(path: string, method: any, body: any) {
      const result = await owner.evaluate(async ({ url, method, body }) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, data: await response.json() };
      }, { url: publicUrl + path, method, body });
      assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
      return result.data;
    }
    const publish = (body: any) => request("/api/v1/publications", "POST", { html, ...body });

    async function render(page: Page, path: string) {
      await openPage(page, publicUrl + path);
      const iframe = await page.waitForSelector("iframe.fs-frame");
      assert.deepEqual(await iframe!.evaluate((el: any) => [el.contentDocument, el.sandbox.contains("allow-same-origin")]), [null, false]);
      const frame = await iframe!.contentFrame();
      await frame!.waitForFunction(() => Boolean(window.comments));
      return frame;
    }

    async function assertDenied(frame: Frame) {
      assert.deepEqual(await frame.evaluate(async () => {
        const permissions = await window.reslope.use("permissions");
        return [await window.comments, await permissions.state("comments"), await permissions.request(["comments"])];
      }), [null, "unavailable", {}]);
    }

    const plain = await publish({ title: "Undeclared comments", visibility: "private" });
    await assertDenied((await render(owner, "/s/" + plain.slug))!);

    const site = await publish({ title: "Composer only", visibility: "public", capabilities: { comments: "composer_only" } });
    const main = "/s/" + site.slug;
    const api = "/api/v1/artifacts/" + site.slug;
    await assertDenied((await render(anonymous, main))!);
    const ownerFrame = await render(owner, main);
    assert.deepEqual(await ownerFrame!.evaluate(async () => {
      const comments = await window.comments;
      const permissions = await window.reslope.use("permissions");
      const target = await comments.anchorFor(document.querySelector("#target"));
      window.target = target;
      const rejected = await Promise.all(["create", "reply", "edit", "delete", "resolve", "reopen", "sendToClaude"]
        .map(method => comments[method]({ body: "Never posted" }).catch((error: any) => error.code)));
      return {
        frozen: Object.isFrozen(comments), send: comments.canSendToClaude(), rejected,
        state: await permissions.state("comments"), quote: target.quote.exact,
        missing: await comments.anchorFor("#missing"),
        forged: await comments.openComposer({ ...target, filePath: "other.html" }).catch((error: any) => error.code),
      };
    }), {
      frozen: true, send: false, rejected: Array(7).fill("unavailable"),
      state: "granted", quote: "Review this heading", missing: null, forged: "invalid_argument",
    });

    await ownerFrame!.evaluate(async () => (await window.comments).openComposer(window.target));
    await owner.waitForSelector(editor, { visible: true });
    assert.equal(await owner.$eval(composer + " .comment-quote-text", node => node.textContent), "Review this heading");
    assert.equal(await owner.$eval(editor, node => (node as HTMLInputElement).value), "");
    assert.deepEqual(writes, []);
    await owner.type(editor, "Posted by the reader");
    const [created] = await Promise.all([
      owner.waitForResponse(response => response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/comments")),
      owner.click(composer + ' button[type="submit"]'),
    ]);
    assert.ok(created.ok());
    const [write] = writes.map(body => JSON.parse(body));
    assert.equal(write.anchor.kind, "html");
    assert.equal(write.anchor.filePath, "index.html");
    assert.equal(write.scope.versionId, site.versionId);
    assert.deepEqual(write.scope.entry, { kind: "main" });

    const view = await request(api + "/shares", "POST", { policy: "public", mode: "view", versionId: site.versionId });
    await assertDenied((await render(owner, "/v/" + view.token))!);
    const pin = await request(api + "/shares", "POST", { policy: "public", mode: "comment", versionId: site.versionId });
    const pinned = await render(owner, "/v/" + pin.token);
    const full = await publish({ slug: site.slug, expected_version: site.versionId, capabilities: { comments: {} } });
    const fullPage = await browser.newPage();
    const fullFrame = await render(fullPage, main + "?version=" + encodeURIComponent(full.versionId));
    assert.deepEqual(await fullFrame!.evaluate(async () => {
      const comments = await window.comments;
      await comments.openComposer();
      return [typeof comments.anchorFor, comments.canSendToClaude(), await comments.create().catch((error: any) => error.code)];
    }), ["function", false, "unavailable"]);
    await fullPage.waitForSelector(editor, { visible: true });
    assert.equal(await fullPage.$(composer + " .comment-quote-text"), null);
    await fullPage.close();
    assert.deepEqual(await pinned!.evaluate(async () => {
      const comments = await window.comments;
      return [typeof comments.anchorFor, typeof comments.openComposer, comments.canSendToClaude()];
    }), ["function", "function", false]);
    await pinned!.evaluate(async () => {
      const comments = await window.comments;
      await comments.openComposer(await comments.anchorFor("#target"));
    });
    await owner.waitForSelector(close, { visible: true });
    await owner.click(close);
    await owner.waitForSelector(close, { hidden: true });

    await publish({ slug: site.slug, expected_version: full.versionId, capabilities: {} });
    assert.deepEqual(await pinned!.evaluate(async () => {
      const cached = await window.comments;
      return [
        await window.reslope.use("comments"), await cached.anchorFor("#target"),
        await cached.openComposer().catch((error: any) => error.code),
      ];
    }), [null, null, "unavailable"]);
    assert.equal(await owner.$(close), null);
    assert.equal(writes.length, 1);
    assert.deepEqual(dialogs, []);
  });
}
