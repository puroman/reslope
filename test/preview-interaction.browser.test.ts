import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { launch, type Browser, type Frame, type Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { previewInteractionBootstrap } from "@/lib/preview-interaction";

describe.skipIf(!process.env.E2E_CHROME)("What a press in the page tells the reader", () => {
  let server: Server, browser: Browser, page: Page, frame: Frame, origin: string;
  beforeAll(async () => {
    server = createServer(({ url }, answer) => {
      answer.setHeader("content-type", "text/html");
      answer.end(url === "/frame"
        ? `<!doctype html><head><base href="${origin}/">${previewInteractionBootstrap()}</head><body><p>Some words to select in this page.</p></body>`
        : `<!doctype html><body style="margin:0"><script>window.dismissed=0;addEventListener("message",({data})=>{if(data.dismissReader)dismissed++})</script><iframe sandbox="allow-scripts" src="/frame" style="width:600px;height:300px;border:0"></iframe></body>`);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  beforeEach(async () => {
    page = await browser.newPage();
    await page.goto(origin);
    frame = page.frames().find(item => item.url().endsWith("/frame"))!;
  });
  const dismissed = async () => {
    await frame.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
    return page.evaluate(() => (window as unknown as { dismissed: number }).dismissed);
  };
  const words = async () => (await (await frame.$("p"))!.boundingBox())!;

  it("reports trusted app controls and edits separately from selection, Escape and scripted clicks", async () => {
    await page.evaluate(() => {
      window.addEventListener("message", event => {
        if (event.data.activity === true) document.body.dataset.activity = "yes";
      });
    });
    await frame.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", "<button>Start</button><input>");
      document.querySelector("button")!.click();
    });
    await frame.click("p");
    await page.keyboard.press("Escape");
    await dismissed();
    expect(await page.evaluate(() => document.body.dataset.activity)).toBeUndefined();
    await frame.click("button");
    await page.waitForSelector("body[data-activity]");
    await page.evaluate(() => { delete document.body.dataset.activity; });
    await frame.type("input", "1");
    await page.waitForSelector("body[data-activity]");
  });

  it("dismisses the bar with a plain click", async () => {
    const { x, y } = await words();
    await page.mouse.click(x + 20, y + 8);
    expect(await dismissed()).toBe(1);
  });

  it("keeps the bar while words are selected, and dismisses it with the next click", async () => {
    const { x, y } = await words();
    await page.mouse.move(x + 2, y + 8);
    await page.mouse.down();
    await page.mouse.move(x + 120, y + 8, { steps: 4 });
    await page.mouse.up();
    expect(await frame.evaluate(() => getSelection()!.toString().length)).toBeGreaterThan(5);
    expect(await dismissed()).toBe(0);
    await page.mouse.click(x + 20, y + 150);
    expect(await dismissed()).toBe(1);
  });

  it("leaves the bar alone while a place for a comment is chosen", async () => {
    await frame.evaluate(() => { document.documentElement.dataset.artifactCommentSelect = "true"; });
    const { x, y } = await words();
    await page.mouse.click(x + 20, y + 8);
    expect(await dismissed()).toBe(0);
  });
});
