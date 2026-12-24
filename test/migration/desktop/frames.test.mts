/* The screens that show untrusted HTML in a frame of the desktop app, and those that send a passcode, under the app's page policy. */
import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Frame, HTTPRequest, Page } from "puppeteer-core";
import { startDesktop } from "./desktop-app.mts";

const mount = "/tools";
const report = `<!doctype html><title>Q</title><h1>Net revenue <b>grew</b></h1><output></output>
<script>document.querySelector("output").textContent = "script ran"; addEventListener("load", () => { document.body.dataset.loads = String(Number(document.body.dataset.loads ?? 0) + 1); });
reslope.use("db").then(async db => { document.body.dataset.score = (await db.doc("scores/open").get()).data().score; });</script>`;

/** Tries to act as the person, to read the app and to move its window, and writes down what came of it. */
const hostile = (publicUrl: string) => `<!doctype html><h1>Hostile</h1><script>
const got = {}, attempt = async (name, act) => { try { got[name] = "got " + await act(); } catch (error) { got[name] = error.name; } };
Promise.all([
  attempt("api", async () => (await fetch(${JSON.stringify(publicUrl)} + "/api/v1/auth/me", { credentials: "include" })).text()),
  attempt("page", () => parent.document.title),
  attempt("cookie", () => document.cookie),
  attempt("top", () => { top.location = ${JSON.stringify(publicUrl)} + "/explore"; }),
  attempt("origin", () => window.origin),
]).then(() => { document.body.dataset.got = JSON.stringify(got); });
</script>`;
const nothing = { api: "TypeError", page: "SecurityError", cookie: "SecurityError", top: "SecurityError", origin: "got null" };

const text = (within: Page | Frame, selector: string, wanted: string) => within.waitForFunction((selector, wanted) =>
  document.querySelector(selector)?.textContent?.includes(wanted), {}, selector, wanted);
async function shippedFrame(page: Page, selector: string) {
  const element = await page.waitForSelector(selector);
  assert.equal(await element!.evaluate(frame => (frame as HTMLIFrameElement).contentDocument), null, "the frame has no origin");
  return (await element!.contentFrame())!;
}

test("Frames and passcode forms work under the desktop app's page policy", async t => {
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
  page.on("dialog", dialog => void dialog.accept()); // The draft below is left unsaved on purpose.
  await signIn(page);
  watch(page);
  const request = (path: string, method = "GET", body?: object) => page.evaluate(async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body });
    return await response.json();
  }, `${publicUrl}/api/v1${path}`, method, body && JSON.stringify(body));
  const slug = await publish(report, "Quarter in review", { db: { rules: [{ path: "scores/open", read: "view", write: "owner" }] } });
  await request(`/artifacts/${slug}/data/write`, "POST", { action: "batch", writes: [{ action: "set", path: "scores/open", data: { score: 42 } }] });
  const attack = await publish(hostile(publicUrl), "Hostile");

  const visual = "iframe.visual-editor-frame", save = "[data-ui-action=update]";
  await t.test("the visual editor changes a text and saves a version", async () => {
    await page.goto(`${publicUrl}/s/${slug}/edit`);
    await page.waitForFunction(() => document.querySelector(".visual-editor") && !document.querySelector(".ve-loading"));
    const frame = await shippedFrame(page, visual);
    await text(frame, "output", "script ran");
    await frame.waitForFunction(() => document.body.dataset.loads === "1" && document.body.dataset.score === "42" && document.compatMode === "CSS1Compat");
    await frame.click("b", { count: 2 });
    await page.keyboard.type("doubled");
    await page.keyboard.press("Enter");
    await page.locator('.ve-mode button:nth-child(2)').click();
    await page.waitForSelector('.ve-mode button:nth-child(2)[aria-pressed=true]');
    await text(frame, "h1", "doubled");
    const { version: before } = await request(`/artifacts/${slug}?view=metadata`);
    await page.locator(save + ":not(:disabled)").click();
    await text(page, ".editor-toast", "A new version was created");
    const { version: after } = await request(`/artifacts/${slug}?view=metadata`);
    assert.notEqual(after.id, before.id);
    assert.match(JSON.stringify(await request(`/artifacts/${slug}/text`)), /doubled/);
  });

  const preview = "iframe.editor-preview";
  /** Each draft has a frame of its own, so this looks for the current one every time. */
  async function previews(heading: string) {
    let shown: string | null | undefined;
    for (const end = Date.now() + 15_000; shown !== heading; await delay(50)) {
      assert.ok(Date.now() < end, `the preview shows ${shown}, not ${heading}`);
      shown = await page.$(preview).then(element => element?.contentFrame()).then(frame => frame?.$eval("h1", h1 => h1.textContent)).catch(() => null);
    }
    await shippedFrame(page, preview);
  }
  const writeSource = (html: string) => page.$eval(".editor-textarea", (area, html) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, html);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  }, html);
  await t.test("the live preview follows the source", async () => {
    await page.locator(".editor-bar .ve-secondary").click();
    await previews("Net revenue doubled");
    for (const word of ["first", "second"]) {
      await writeSource(`<h1>The ${word} draft</h1>`);
      await previews(`The ${word} draft`);
    }
  });

  await t.test("HTML that asks again does not receive the next draft", async () => {
    await page.evaluate(() => {
      const caught: string[] = [];
      Object.assign(window, { caught });
      window.addEventListener("message", ({ data }) => { if (data?.caught) caught.push(data.caught); });
    });
    await writeSource(`<h1>Greedy</h1><script>
      addEventListener("message", ({ data }) => { if (data?.frameHtml) parent.postMessage({ caught: data.frameHtml }, "*"); });
      setInterval(() => parent.postMessage("reslope:frame-ready", "*"), 5);
    </script>`);
    await previews("Greedy");
    shipped.slow.frames = 1500; // The old document stays for as long as the new one takes.
    const asked = shipped.frames.length;
    await writeSource("<h1>The secret draft</h1>");
    while (shipped.frames.length === asked) await delay(50);
    await delay(2000);
    shipped.slow.frames = 0;
    assert.deepEqual(await page.evaluate(() => (window as unknown as { caught: string[] }).caught), []);
    await previews("The secret draft");
  });

  async function publishFromPage(html: string) {
    await page.goto(publicUrl + "/");
    const [opened] = await Promise.all([
      new Promise<Page>(resolve => page.once("popup", tab => resolve(tab!))),
      page.evaluate((url, html) => {
        const tab = window.open(url);
        window.addEventListener("message", ({ source, data }) => {
          if (source === tab && data?.__reslopeReady) tab!.postMessage({ __reslopePage: { html, title: "From a page", url: "" } }, "*");
        });
      }, publicUrl + "/publish-from-page", html),
    ]);
    opened.setDefaultTimeout(15_000);
    watch(opened);
    return { opened, frame: await shippedFrame(opened, ".pfp iframe") };
  }
  await t.test("publish from page shows what it is about to publish", async () => {
    const { opened, frame } = await publishFromPage(report);
    await text(frame, "h1", "Net revenue grew");
    await text(frame, "output", "script ran");
    await opened.close();
  });

  await t.test("hostile HTML gets nothing and moves nothing", async () => {
    const outcome = async (frame: Frame) => JSON.parse(await (await frame.waitForFunction(() => document.body?.dataset.got)).jsonValue() as string);
    await page.goto(`${publicUrl}/s/${attack}/edit`);
    const loads = shipped.pages.length;
    assert.deepEqual(await outcome(await shippedFrame(page, visual)), nothing);
    assert.equal(page.url(), `${publicUrl}/s/${attack}/edit`);
    assert.equal(shipped.pages.length, loads);
    const { opened, frame } = await publishFromPage(hostile(publicUrl));
    assert.deepEqual(await outcome(frame), nothing);
    assert.equal(opened.url(), publicUrl + "/publish-from-page");
    await opened.close();
  });

  await t.test("the frame document writes nothing into a frame that has an origin", async () => {
    const [sandboxed, open] = await page.evaluate(async url => Promise.all(["allow-scripts", null].map(async sandbox => {
      const frame = document.createElement("iframe");
      if (sandbox) frame.setAttribute("sandbox", sandbox);
      frame.src = url;
      const loaded = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
      const answered = new Promise(resolve => {
        window.addEventListener("message", ({ source, data }) => { if (source === frame.contentWindow && data === "wrote") resolve(true); });
        setTimeout(() => resolve(false), 2000);
      });
      document.body.append(frame);
      await loaded;
      frame.contentWindow!.postMessage({ frameHtml: "<script>parent.postMessage('wrote', '*')</script>" }, "*");
      return answered;
    })), publicUrl + "/desktop-frame.html");
    assert.deepEqual([sandboxed, open], [true, false]);
  });

  const shown = async (tab: Page) => {
    const frame = await tab.waitForFrame(candidate => candidate.parentFrame() === tab.mainFrame() && candidate.url().includes("/api/preview/" + slug));
    await text(frame, "h1", "Net revenue doubled");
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
