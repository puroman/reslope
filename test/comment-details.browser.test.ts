import { mkdirSync } from "node:fs";
import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

type Call = { method: string; path: string; share?: string; body?: unknown };
type Reply = { status?: number; body?: unknown; opened?: Promise<void> };

describe.skipIf(!process.env.E2E_CHROME)("Following and notices in the browser", () => {
  const calls: Call[] = [], replies = new Map<string, Reply[]>();
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  const FOLLOW = "GET subscription", SAVE = "POST subscription";
  const answers: Record<string, unknown> = { [FOLLOW]: { following: false } };
  /** Decides the next answer to a request; without one the usual answer is sent. */
  const next = (call: string, reply: Reply) => { replies.set(call, [...replies.get(call) ?? [], reply]); };
  const held = (call: string, body?: unknown) => { let open = () => {}; next(call, { body, opened: new Promise(resolve => { open = resolve; }) }); return () => open(); };
  const count = (call: string) => calls.filter(({ method, path }) => call === `${method} ${path.split("/").at(-1)}`).length;

  beforeAll(async () => {
    screen = await openScreen("test/fixtures/comment-details.tsx", async (request, response) => {
      let sent = "";
      for await (const chunk of request) sent += chunk;
      const method = request.method!, path = request.url!, key = `${method} ${path.split("/").at(-1)}`, body = sent ? JSON.parse(sent) : undefined;
      calls.push({ method, path, share: String(request.headers["x-artifact-share"]), body });
      const reply = replies.get(key)?.shift();
      await reply?.opened;
      response.writeHead(reply?.status ?? 200, { "content-type": "application/json" });
      response.end(JSON.stringify(reply?.body ?? (key === SAVE ? body : answers[key])));
    });
  }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    calls.length = 0; replies.clear();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(5000);
  });
  const visit = (query = "") => page.goto(`${screen.origin}/?${query}`);
  const text = (selector: string) => page.$eval(selector, node => node.textContent);
  const settled = (selector: string, wanted: string) => page.waitForFunction((where, what) => document.querySelector(where)?.textContent?.includes(what), {}, selector, wanted);

  describe("Following", () => {
    const button = ".discussion-follow button", pressed = (state: boolean) => page.waitForSelector(`${button}[aria-pressed="${state}"]:not(:disabled)`);

    it("shows the reader's choice and saves a new one", async () => {
      await visit();
      await pressed(false);
      expect((await text(button))!.trim()).toBe("Follow discussion");
      await page.click(button);
      await pressed(true);
      expect((await text(button))!.trim()).toBe("Following");
      expect(calls.at(-1)).toEqual({ method: "POST", path: "/api/v1/artifacts/demo/comments/t1/subscription", share: "share", body: { following: true } });
      await page.click(button);
      await pressed(false);
      expect(calls.at(-1)!.body).toEqual({ following: false });
    });

    it("reads the committed choice when returning while a follow is saving", async () => {
      const release = held(SAVE);
      await visit("switch");
      await pressed(false);
      await page.click(button);
      await expect.poll(() => count(SAVE)).toBe(1);
      await page.click("#switch");
      await pressed(false);
      await page.click("#switch");
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      answers[FOLLOW] = { following: true };
      try {
        release();
        await pressed(true);
        await page.click(button);
        await expect.poll(() => count(SAVE)).toBe(2);
        expect(calls.at(-1)?.body).toEqual({ following: false });
      } finally { answers[FOLLOW] = { following: false }; }
    });

    it("keeps the old choice and says so when saving fails", async () => {
      await visit();
      await pressed(false);
      next(SAVE, { status: 503 });
      await page.click(button);
      await settled(".discussion-follow [role=alert]", "Could not update subscription.");
      await pressed(false);
      await page.click(button);
      await pressed(true);
      expect(await page.$(".discussion-follow [role=alert]")).toBeNull();
    });

    it("saves once and keeps the keyboard on the button meanwhile", async () => {
      await visit();
      await pressed(false);
      const release = held(SAVE);
      await page.focus(button);
      await page.keyboard.press("Enter");
      await expect.poll(() => count(SAVE)).toBe(1);
      await page.keyboard.press("Enter");
      expect(await page.evaluate(selector => document.activeElement === document.querySelector(selector), button)).toBe(true);
      release();
      await page.waitForSelector(`${button}[aria-pressed="true"]`);
      expect(count(SAVE)).toBe(1);
      expect(await page.evaluate(selector => document.activeElement === document.querySelector(selector), button)).toBe(true);
    });

    it("can be asked again after it failed to load", async () => {
      for (let n = 0; n < 2; n++) next(FOLLOW, { status: 503 });
      await visit();
      await settled(".discussion-follow [role=alert]", "Could not update subscription.");
      await expect.poll(() => count(FOLLOW)).toBe(2);
      answers[FOLLOW] = { following: true };
      try {
        await page.locator(button).click();
        await pressed(true);
        expect(await page.$(".discussion-follow [role=alert]")).toBeNull();
        expect(count(SAVE)).toBe(0);
      } finally { answers[FOLLOW] = { following: false }; }
    });
  });

  describe("Notices", () => {
    it("takes a success away by itself and keeps a failure until it is dismissed", async () => {
      await visit();
      await page.click("#succeed");
      await page.waitForSelector('.comment-notice[data-success="true"]');
      expect(await text(".comment-notice")).toBe("Comment link copied");
      await page.waitForSelector(".comment-notice", { hidden: true });
      await page.click("#fail");
      await page.waitForSelector('.comment-notice[data-success="false"]');
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 3200)));
      expect(await text(".comment-notice")).toBe("Could not copy link");
      await page.click('.comment-notice [aria-label="Dismiss"]');
      await page.waitForSelector(".comment-notice", { hidden: true });
    });

    it("shows the newest notice", async () => {
      await visit();
      await page.click("#succeed");
      await page.click("#fail");
      expect(await text(".comment-notice")).toBe("Could not copy link");
      await page.click("#succeed");
      expect(await text(".comment-notice")).toBe("Comment link copied");
    });
  });

  /** DETAILS_SHOTS=<folder> saves every state, for comparing two builds. */
  it.runIf(process.env.DETAILS_SHOTS)("takes screenshots", async () => {
    mkdirSync(process.env.DETAILS_SHOTS!, { recursive: true });
    for (const theme of ["light", "dark"]) for (const width of [1280, 390]) {
      const shot = async (name: string) => {
        await page.evaluate(async () => { await document.fonts.ready; document.getAnimations().forEach(animation => animation.finish()); });
        await page.screenshot({ path: `${process.env.DETAILS_SHOTS}/${name}-${width}-${theme}.png` as `${string}.png` });
      };
      await page.setViewport({ width, height: 420 });
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await visit();
      await page.waitForSelector(".discussion-follow button:not(:disabled)");
      await shot("closed");
      await visit();
      await page.click(".discussion-follow button");
      await page.waitForSelector('.discussion-follow button[aria-pressed="true"]:not(:disabled)');
      await page.click("#succeed");
      await shot("success");
      await visit();
      await page.waitForSelector(".discussion-follow button:not(:disabled)");
      next(SAVE, { status: 503 });
      await page.click(".discussion-follow button");
      await page.waitForSelector(".discussion-follow [role=alert]");
      await page.click("#fail");
      await shot("failures");
    }
  }, 60_000);
});
