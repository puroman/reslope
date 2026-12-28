import assert from "node:assert/strict";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const html = `<!doctype html><html><head><title>Downloads fixture</title></head><body>
<button id="generate">Generate</button>
<script>
  window.downloads = window.reslope.use("downloads");
  window.save = async input => (await window.downloads).save(input).catch(error => error.code);
  document.querySelector("#generate").onclick = () => {
    window.outcome = window.save(window.file);
  };
</script></body></html>`;
const dialog = '[role="alertdialog"]';

for (const mount of ["", "/migration"]) {
  test("Reader downloads save exact bytes and honor live grants and cancellation at " + (mount || "/"), {
    timeout: 120_000, skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL),
  }, async t => {
    const { browser, publicUrl, directory } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const viewer = await (await signedOutContext(browser, publicUrl)).newPage();
    owner.setDefaultTimeout(15_000);
    viewer.setDefaultTimeout(15_000);
    const downloads = join(directory, "downloads");
    await mkdir(downloads);
    await (viewer.browserContext() as any).setDownloadBehavior({ policy: "allow", downloadPath: downloads });

    const ownerButton = 'button[name="account"][value="owner"]';
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await owner.waitForSelector(ownerButton);
    await Promise.all([owner.waitForNavigation(), owner.click(ownerButton)]);

    async function request(path: string, method: any, body?: any) {
      return owner.evaluate(async ({ url, method, body }) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw new Error("Fixture HTTP error " + response.status + " at " + url);
        return response.status === 204 ? null : response.json();
      }, { url: publicUrl + path, method, body });
    }
    const publish = (body: any) => request("/api/v1/publications", "POST", { html, ...body });
    const initial = await publish({ title: "Downloads fixture", visibility: "public" });
    const site = await publish({ slug: initial.slug, expected_version: initial.versionId, capabilities: { downloads: true } });
    const route = "/s/" + site.slug;
    const api = "/api/v1/artifacts/" + site.slug;

    async function render(page: Page, path: string, selector = "iframe.fs-frame") {
      await openPage(page, publicUrl + path);
      const iframe = await page.waitForSelector(selector);
      assert.deepEqual(await iframe!.evaluate((el: any) => [el.contentDocument, el.sandbox.contains("allow-same-origin")]), [null, false]);
      const frame = await iframe!.contentFrame();
      await frame!.waitForFunction(() => Boolean(window.downloads));
      return frame;
    }
    async function start(frame: Frame, filename: any, text?: string) {
      await frame.evaluate(({ filename, text }: { filename: any; text?: string }) => {
        window.file = { filename, data: text ?? new Uint8Array([7, 0, 255, 128, 6]).subarray(1, 4) };
      }, { filename, text });
      await frame.click("#generate");
      await viewer.waitForSelector(dialog, { visible: true });
    }
    const granted = (frame: Frame) => frame.evaluate(async () => {
      const permissions = await window.reslope.use("permissions");
      return [Boolean(await window.downloads), await permissions.state("downloads")];
    });

    const historical = await render(owner, route + "?version=" + encodeURIComponent(initial.versionId));
    assert.deepEqual(await granted(historical!), [false, "unavailable"]);
    const raw = await browser.newPage();
    await openPage(raw, publicUrl + "/api/preview/" + site.slug + "/");
    assert.equal(await raw.evaluate(() => window.downloads), null);

    await viewer.bringToFront();
    const share = await request(api + "/shares", "POST", { policy: "public", mode: "view", versionId: site.versionId });
    const pin = await render(viewer, "/v/" + share.token + "?presentation=1");
    assert.deepEqual(await granted(pin!), [true, "granted"]);
    assert.deepEqual(await pin!.evaluate(async () => Promise.all([
      window.save({ filename: "../data.csv", data: "x" }),
      window.save({ filename: "data.csv.exe", data: "x" }),
      window.save({ filename: "data.csv", data: "x", exportToken: "unused" }),
    ])), ["bad_request", "rejected_extension", "request_unknown"]);
    assert.equal(await viewer.$(dialog), null);

    await start(pin!, "saved.PNG");
    assert.match(await viewer.$eval(dialog, node => node.textContent), /saved\.PNG \(3 bytes\)/);
    assert.deepEqual(await readdir(downloads), []);
    assert.equal(await pin!.evaluate(() => window.save({ filename: "second.txt", data: "second" })), "rate_limited");
    await viewer.locator(dialog + " button[type=submit]").click();
    assert.deepEqual(await pin!.evaluate(() => window.outcome), { status: "saved" });
    async function savedFile(name: string) {
      let saved;
      for (let attempt = 0; attempt < 100 && !saved?.length; attempt++) {
        saved = await readFile(join(downloads, name)).catch(error => {
          if (error.code !== "ENOENT") throw error;
        });
        if (!saved?.length) await delay(50);
      }
      return saved;
    }
    assert.deepEqual(await savedFile("saved.PNG"), Buffer.from([0, 255, 128]));

    const own = await pin!.evaluate(() => {
      const data = "<!doctype html>\n" + document.documentElement.outerHTML;
      window.outcome = window.save({ filename: "own.html", data });
      return data;
    });
    assert.match(own, /<base href="[^"]*\/api\/preview\/[^"]*"><script data-artifact-bootstrap/);
    await viewer.waitForSelector(dialog, { visible: true });
    await viewer.locator(dialog + " button[type=submit]").click();
    assert.deepEqual(await pin!.evaluate(() => window.outcome), { status: "saved" });
    const page = String(await savedFile("own.html"));
    assert.ok(page.startsWith("<!doctype html>\n<html"));
    assert.match(page, /<title>Downloads fixture<\/title>[^]*window\.reslope\.use\("downloads"\)/);
    assert.doesNotMatch(page, /data-artifact-|data-theme|<base|\/api\/preview\//);

    await start(pin!, "cancelled.csv", "name,score\n燕,4\n");
    await viewer.click(dialog + " button[type=button]");
    assert.equal(await pin!.evaluate(() => window.outcome), "declined");

    await start(pin!, "navigated.txt", "navigation");
    await Promise.all([pin!.waitForNavigation(), pin!.evaluate(() => location.reload())]);
    await viewer.waitForSelector(dialog, { hidden: true });

    const revoked = await request(api + "/shares", "POST", { policy: "public", mode: "view", versionId: site.versionId });
    const revokedFrame = await render(viewer, "/v/" + revoked.token + "?presentation=1");
    await start(revokedFrame!, "revoked.txt", "revoked");
    await request(api + "/shares/" + revoked.share.id, "DELETE");
    await viewer.locator(dialog + " button[type=submit]").click();
    assert.equal(await revokedFrame!.evaluate(() => window.outcome), "unavailable");

    const pinned = await render(viewer, "/v/" + share.token + "?presentation=1");
    await start(pinned!, "withdrawn.txt", "withdrawn");
    await publish({ slug: site.slug, expected_version: site.versionId, capabilities: {} });
    await viewer.locator(dialog + " button[type=submit]").click();
    assert.equal(await pinned!.evaluate(() => window.outcome), "unavailable");
    assert.deepEqual(await pinned!.evaluate(() => window.reslope.use("downloads")), null);
    assert.deepEqual((await readdir(downloads)).sort(), ["own.html", "saved.PNG"]);
  });
}
