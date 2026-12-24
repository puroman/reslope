import assert from "node:assert/strict";
import test from "node:test";
import { mountPath, openPage, startClientHarness } from "./fixture.mts";

const mount = process.env.RESLOPE_MULTI_CLIENT_URL ? mountPath(process.env.RESLOPE_MULTI_CLIENT_URL) : "/gallery-test";
test("script-created private images revalidate and only the latest src decodes", { timeout: 100_000 }, async t => {
  const { browser, publicUrl } = await startClientHarness(t, mount);
  const page = await browser.newPage();
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  await Promise.all([page.waitForNavigation(), page.locator("button[name=account][value=owner]").click()]);
  const site = await page.evaluate(async base => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const response = await fetch(base + "/api/v1/publications", {
      method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ title: "Scripted images", visibility: "private", files: [
        { path: "index.html", content: '<main></main><script>document.querySelector("main").innerHTML=\'<img src="one.png">\'</script>' },
        ...["one.png", "two.png"].map(path => ({ path, content: png, encoding: "base64" })),
      ] }),
    });
    if (!response.ok) throw Error("Publication HTTP " + response.status);
    const receipt = await response.json();
    if (receipt.slug) return receipt;
    for (let attempt = 0; attempt < 80; attempt++) {
      const job = await (await fetch(base + "/api/v1/uploads/" + encodeURIComponent(receipt.versionId))).json();
      if (job.status === "completed") return job.result;
      if (job.status === "failed") throw Error(job.error);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw Error("Timed out publishing the gallery fixture");
  }, publicUrl);
  const reader = publicUrl + "/s/" + site.slug;
  let rasterRequests = 0;
  page.on("request", req => { if (req.url().endsWith("/one.png?__artifact_raster=1")) rasterRequests++; });
  for (let n = 1; n <= 2; n++) {
    rasterRequests = 0;
    await openPage(page, reader);
    const frame = await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame();
    await frame!.waitForFunction(() => document.images[0]?.currentSrc.startsWith("blob:") && document.images[0].naturalWidth === 1);
    assert.equal(rasterRequests, 1);
    const changed = await frame!.evaluate(async () => {
      const image = new Image();
      image.src = "one.png";
      const initiallyComplete = image.complete;
      const stale = image.decode().then(() => false, error => error.name === "EncodingError");
      image.src = "two.png";
      await image.decode();
      return [initiallyComplete, await stale, image.naturalWidth, image.src.endsWith("/two.png"), image.currentSrc.startsWith("blob:")];
    });
    assert.deepEqual(changed, [false, true, 1, true, true]);
    const lazy = await frame!.evaluate(async () => {
      const image = new Image(40, 40);
      image.loading = "lazy";
      image.src = "two.png";
      document.body.prepend(image);
      const pending = !image.complete;
      await image.decode();
      image.remove();
      await new Promise(resolve => setTimeout(resolve, 0));
      return [pending, image.complete, image.naturalWidth, image.currentSrc.startsWith("blob:")];
    });
    assert.deepEqual(lazy, [true, true, 1, true]);
    const detached = await frame!.evaluate(async () => {
      const image = new Image();
      document.body.append(image);
      image.src = "two.png";
      const ready = image.decode();
      image.remove();
      await ready;
      return image.naturalWidth;
    });
    assert.equal(detached, 1);
    if (n === 2) {
      const session = (await page.browserContext().cookies()).find(cookie => cookie.name === "reslope_session");
      assert.ok(session);
      await page.browserContext().deleteCookie(session);
      const refused = page.waitForResponse(response => response.url().endsWith("/one.png?__artifact_raster=1") && response.status() === 404);
      const decoded = await frame!.evaluate(async () => {
        const image = new Image();
        const failed = new Promise(resolve => image.addEventListener("error", () => resolve(true), { once: true }));
        image.src = "one.png";
        return Promise.all([image.decode().then(() => true, () => false), failed]);
      });
      assert.deepEqual(decoded, [false, true]);
      assert.match((await refused).request().headers()["if-none-match"], /^"[a-f0-9]{64}"$/);
    }
    await page.goto("about:blank");
  }
});
