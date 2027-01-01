import assert from "node:assert/strict";
import test from "node:test";
import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import { frameOf, openChromium } from "../../apps/web/test/chromium.mts";
import { startFixtureApi, startWeb } from "../../apps/web/test/fixtures.mts";
import { activity } from "../../src/lib/template-library/starters/activity";
import { framePage, viewingPolicy } from "../../src/lib/viewing/page";

test("a protected shortcut cold starts the real activity club and replays only after online unlock", async t => {
  const basePath = "/team", api = await startFixtureApi(t, { readerFixture: true, apiPath: basePath });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl, basePath }));
  const browser = await openChromium(t, { bar: true });
  await browser.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const launch = api.apiUrl + "/launch/fixture-reader/" + "a".repeat(64);
  const account = "synthetic-private-user-id", app = api.apiUrl + "/api/v1/artifacts/q3", url = api.apiUrl + "/api/preview/q3~v3.secret/";
  const passphrase = "correct offline phrase";
  const writes: string[] = [];
  let acknowledge = account;
  // Include room for bundled fonts, images and a full component library.
  const appHtml = activity.files["index.html"] + "<!--" + "x".repeat(2_700_000) + "-->";
  const club = (binding: string) => framePage(appHtml, {
    root: new URL(url).pathname, reader: new URL(launch).origin, path: "index.html", mount: basePath,
    readerBinding: binding, database: true, forApp: binding === "offline-binding",
  });
  await page.setRequestInterception(true);
  page.on("request", request => {
    const href = request.url(), headers = { "reslope-account": acknowledge };
    const answer = (data: unknown) => request.respond({ status: 200, contentType: "application/json", headers, body: JSON.stringify(data) });
    if (href === url || href.startsWith(api.apiUrl + "/api/preview/q3/?")) {
      const binding = href === url ? "offline-binding" : new URL(href).searchParams.get("__artifact_data_reader")!;
      return request.respond({ status: 200, contentType: "text/html", headers: { "content-security-policy": viewingPolicy() }, body: club(binding) });
    }
    if (href.startsWith(app + "/preview-address?")) return answer({ artifactId: "fixture-reader", versionId: "ver-current", binding: "offline-binding", uses: ["db", "user"], url });
    if (href.startsWith(api.apiUrl + "/api/v1/launch/")) return answer({ id: "fixture-reader", account: "a".repeat(64), versionId: "ver-current", slug: "q3" });
    if (href.startsWith(app + "/data/runtime?")) {
      const input = JSON.parse(request.postData()!);
      return answer(input.action === "me" ? { id: "opaque" } : input.action === "can" ? true : { user: "granted" });
    }
    if (href.startsWith(app + "/data/write?")) {
      assert.equal(request.headers()["reslope-account"], account);
      const { writes: [write] } = JSON.parse(request.postData()!);
      assert.match(write.path, /^data\/users\/opaque\/private\/activities\//);
      writes.push(write.data.note);
      return answer({ generation: 1, writes: [{ path: write.path, version: 1 }] });
    }
    if (href === app + "/data" || href.startsWith(app + "/data?")) {
      return request.respond({ status: 200, contentType: "application/json", headers: { ...headers, [dataPageWriteHeader]: "live-grant" }, body: "{}" });
    }
    return request.continue();
  });
  await page.goto(launch + "#install");
  await page.locator("::-p-text(Enable offline access)").click();
  await page.locator('input[type="password"]').fill(passphrase);
  await page.locator("::-p-text(Save offline copy)").click();
  await page.waitForSelector("::-p-text(Offline copy saved)");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  api.changeLaunch("disconnected");
  await page.reload();
  await page.waitForSelector("::-p-text(You’re offline)");
  const unlock = async (password: string, label: string) => {
    await page.waitForSelector('input[type="password"]');
    await page.locator('input[type="password"]').fill(password);
    await page.locator("::-p-text(" + label + ")").click();
  };
  await unlock("wrong passphrase", "Unlock offline");
  await page.waitForSelector("::-p-text(Could not unlock)");
  assert.equal(await page.$("iframe"), null);
  await unlock(passphrase, "Unlock offline");
  const frame = await frameOf(await page.waitForSelector("iframe"));
  assert.equal(await page.$eval("iframe", el => el.getAttribute("sandbox")), "allow-scripts allow-forms");
  await frame.waitForSelector("::-p-text(Offline journal)");
  assert.equal(await page.$eval("iframe", el => el.srcdoc.includes("v3.secret")), false);
  assert.equal(await frame.evaluate(() => window.origin), "null");
  assert.deepEqual(await page.evaluate(() => caches.keys()), []);
  await frame.type("#note", "Private workout");
  await frame.evaluate(() => (document.querySelector("#workout") as HTMLFormElement).requestSubmit());
  await frame.waitForSelector("::-p-text(Saved on this device)");
  assert.deepEqual(writes, []);
  await page.reload();
  await unlock(passphrase, "Unlock offline");
  const restored = await frameOf(await page.waitForSelector("iframe"));
  await restored.waitForSelector("::-p-text(Saved on this device)");
  assert.equal(await restored.$eval("#note", el => (el as HTMLInputElement).value), "Private workout");
  api.changeLaunch("ready");
  acknowledge = "different-account";
  await page.reload();
  await unlock(passphrase, "Unlock and sync");
  const refused = await frameOf(await page.waitForSelector("iframe"));
  await refused.waitForSelector("::-p-text(Read only)");
  assert.deepEqual(writes, []);
  acknowledge = account;
  await page.reload();
  const sync = page.waitForRequest(req => req.url().startsWith(app + "/data/write?"));
  await unlock(passphrase, "Unlock and sync");
  await sync;
  assert.deepEqual(writes, ["Private workout"]);
  api.changeLaunch("revoked");
  await page.reload();
  await page.waitForSelector("::-p-text(Can’t open this shortcut)");
  api.changeLaunch("disconnected");
  await page.reload();
  await page.waitForSelector("::-p-text(You’re offline)");
  assert.equal(await page.$("iframe, input"), null);
  api.changeLaunch("ready");
  await page.reload();
  await page.locator("::-p-text(Remove offline copy)").click();
  await page.locator("::-p-text(Delete offline copy)").click();
  await page.waitForSelector("iframe");
  await page.reload();
  await page.waitForSelector("iframe");
  assert.equal(await page.$('input[type="password"]'), null);
});
