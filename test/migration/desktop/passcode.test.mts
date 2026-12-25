/* The screens that send a passcode, under the desktop app's page policy. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Frame, HTTPRequest, Page } from "puppeteer-core";
import { startDesktop } from "./desktop-app.mts";

const mount = "/tools";
const report = "<!doctype html><title>Q</title><h1>Net revenue grew</h1>";

const text = (within: Page | Frame, selector: string, wanted: string) => within.waitForFunction((selector, wanted) =>
  document.querySelector(selector)?.textContent?.includes(wanted), {}, selector, wanted);

test("Passcode forms and approvals work under the desktop app's page policy", async t => {
  const { browser, shipped, gateway, publish, signIn } = await startDesktop(t, mount);
  const { publicUrl } = gateway;
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  const watched: string[] = [], blocked: string[] = [];
  function watch(tab: Page) {
    // A form that the browser posts itself loads a document from the API that is no preview.
    tab.on("request", request => {
      const { pathname } = new URL(request.url());
      if (request.resourceType() === "document" && pathname.includes("/api/") && !pathname.includes("/api/preview/")) watched.push(request.method() + " " + pathname);
    });
    tab.on("console", message => { if (/Content Security Policy/i.test(message.text())) blocked.push(message.text()); });
  }
  await signIn(page);
  watch(page);
  const request = (path: string, method = "GET", body?: object) => page.evaluate(async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body });
    return await response.json();
  }, `${publicUrl}/api/v1${path}`, method, body && JSON.stringify(body));
  const slug = await publish(report, "Quarter in review");

  const shown = async (tab: Page) => {
    const frame = await tab.waitForFrame(candidate => candidate.parentFrame() === tab.mainFrame() && candidate.url().includes("/api/preview/" + slug));
    await text(frame, "h1", "Net revenue grew");
  };
  const share = await request(`/artifacts/${slug}/shares`, "POST", { policy: "passcode", mode: "view" });
  const main = await request(`/artifacts/${slug}/main-sharing`, "PUT", { action: "custom", policy: { audience: "passcode", comments: true } });
  for (const { name, path, passcode, message, slow } of [
    { name: "share", path: "/v/" + share.token, passcode: share.passcode, message: "Incorrect passcode. Please try again.", slow: "Too many attempts. Please try again later." },
    { name: "main", path: "/s/" + slug, passcode: main.passcode, message: "Incorrect passcode", slow: "Too many attempts. Try again later." },
  ]) {
    const guest = await browser.createBrowserContext();
    const tab = await guest.newPage();
    tab.setDefaultTimeout(15_000);
    watch(tab);
    const enter = async (code: string) => {
      const input = await tab.waitForSelector("input[name=passcode]", { visible: true });
      await input!.click({ count: 3 });
      await input!.type(code);
      await tab.locator("main button[type=submit]").click();
    };
    const says = (message: string) => tab.waitForFunction(message => document.querySelector("form [role=alert]")?.textContent === message, {}, message);
    /** Answers the passcode in place of the server. Without a status the request fails. */
    async function answering(status: number | undefined, act: () => Promise<unknown>) {
      const answer = (request: HTTPRequest) => void (!request.url().includes("/unlock") ? request.continue()
        : status ? request.respond({ status, contentType: "application/json", body: "{}" }) : request.abort());
      await tab.setRequestInterception(true);
      tab.on("request", answer);
      try { await act(); } finally {
        tab.off("request", answer);
        await tab.setRequestInterception(false);
      }
    }
    await tab.goto(publicUrl + path);

    await t.test(`the ${name} passcode form says that the server does not answer`, async () => {
      for (const status of [503, undefined]) {
        await answering(status, async () => { await enter("wrong"); await says("The service is temporarily unavailable."); });
        await tab.reload();
      }
    });
    await t.test(`the ${name} passcode form says that there were too many attempts, also without a passcode`, async () => {
      await answering(429, async () => { await enter("  "); await says(slow); });
    });
    await t.test(`the ${name} passcode opens the artifact, and a wrong one says so`, async () => {
      assert.match(passcode, /^[2-9A-HJ-NP-Z]{6}$/);
      await enter("wrong");
      await says(message);
      await enter(passcode);
      await shown(tab);
      assert.equal(tab.url(), publicUrl + path);
      assert.deepEqual(watched, [], "the window stays on shipped pages");
    });
    await guest.close();
  }

  await t.test("approvals open in the browser", async () => {
    for (const path of ["/oauth/authorize?client_id=app&state=1", "/activate?code=ABCD-EFGH"]) {
      await page.goto(publicUrl + path);
      const link = await page.waitForSelector("main a[target=_blank][rel=noopener]");
      assert.equal(await link!.evaluate(anchor => (anchor as HTMLAnchorElement).href), publicUrl + path);
      assert.equal(await page.$("main form"), null);
    }
  });

  assert.deepEqual(watched, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(shipped.refused, []);
});
