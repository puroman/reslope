import type { Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

const question = '[role="alertdialog"]';
const confirm = question + ' button[type="submit"]';
const hint = ".upload-leave-hint";

describe.skipIf(!process.env.E2E_CHROME)("Leaving a transfer in the browser", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>;
  let page: Page;
  let previous: "queued" | "completed";
  let starts: number;

  beforeAll(async () => {
    screen = await openScreen("test/fixtures/upload-leave-browser.tsx", async (request, response) => {
      const path = new URL(request.url!, "http://localhost").pathname;
      const reply = (data: object, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
      if (path === "/api/v1/auth/me") reply({ user: { id: "curator" }, uploadLimits: { archiveChunks: 1, packageUploads: 1 } });
      else if (path === "/api/v1/me/sharing/preferences") reply({ defaultTenant: null, tenants: [] });
      else if (path === "/api/v1/uploads/old") reply({ versionId: "old", status: previous });
      else if (path === "/api/v1/uploads" && request.method === "POST") {
        starts++;
        reply({ error: "Stopped at the start of the new transfer" }, 400);
      } else reply({ jobs: [] });
    });
  }, 60_000);

  beforeEach(async () => {
    starts = 0;
    page = await screen.browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    await page.setViewport({ width: 800, height: 600 });
  });

  afterEach(async () => { await page?.close(); });
  afterAll(async () => { await screen?.close(); });

  const asked = () => page.waitForSelector(question + "[data-open]");
  const closed = () => page.waitForSelector(question, { hidden: true });
  const at = (path: string) => page.waitForFunction(value => location.pathname === value, {}, path);

  describe("A remembered ZIP has the same size but no digest", () => {
    async function choose(status: typeof previous) {
      previous = status;
      await page.goto(screen.origin + "/uploader?status=" + status);
      await page.waitForSelector('input[type="file"]');
      await page.$eval('input[type="file"]', input => {
        localStorage.setItem('archive-upload::curator:server-verified:3:["",false,"report.zip"]', `${Date.now() + 60_000} key old`);
        const selection = new DataTransfer();
        selection.items.add(new File(["new"], "report.zip"));
        (input as HTMLInputElement).files = selection.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const submit = '[role="dialog"][data-open] button[data-variant="primary"]';
      await page.waitForSelector(submit);
      await page.click(submit);
      await asked();
      expect(await page.$eval(question, el => el.textContent)).toContain("This browser cannot tell");
      expect(starts).toBe(0);
    }

    async function checkSaved(kept: boolean) {
      await closed();
      await page.waitForSelector(hint, { hidden: true });
      expect(starts).toBe(0);
      const remembered = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("archive-upload:")));
      expect(remembered).toHaveLength(kept ? 1 : 0);
    }

    it.each(["queued", "completed"] as const)("can start again instead of using a %s job", async status => {
      await choose(status);
      const opened = page.waitForResponse(req => req.request().method() === "POST" && req.url().endsWith("/api/v1/uploads"));
      await page.click(question + ' button[type="button"]');
      expect((await opened).status()).toBe(400);
      await page.waitForSelector(hint, { hidden: true });
      expect(starts).toBe(1);
    });

    it("can resume the queued job without sending more bytes", async () => {
      await choose("queued");
      await page.click(confirm);
      await checkSaved(false);
      expect(await page.$eval("output", node => node.textContent)).toBe("old");
    });

    it("Escape keeps a completed job available for a later decision", async () => {
      await choose("completed");
      await page.keyboard.press("Escape");
      await checkSaved(true);
    });
  });

  describe("The browser is still sending files", () => {
    beforeEach(async () => {
      await page.goto(screen.origin);
      await page.waitForSelector("#send");
    });

    async function followLink() {
      await page.click("#send");
      await page.click('a[href="/next"]');
      await asked();
    }

    it("can stay on the page with Escape and leave once the server takes over", async () => {
      await followLink();
      await page.waitForFunction(selector => document.activeElement === document.querySelector(selector), {}, question + " button");
      expect(await page.$eval(question + " button", button => button.getAttribute("data-variant"))).toBe("primary");
      for (const width of [1100, 390]) {
        await page.setViewport({ width, height: 800 });
        expect(await page.$eval(question, el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({ path: `/tmp/upload-leave-${width}.png` });
      }
      await page.keyboard.press("Escape");
      await closed();
      expect(new URL(page.url()).pathname).toBe("/");
      expect(await page.$(hint)).toBeTruthy();
      await page.click('a[href="/next"]');
      await asked();
      await page.click(question + ' button[type="button"]');
      await closed();
      expect(new URL(page.url()).pathname).toBe("/");
      await page.click("#accepted");
      await page.click("a");
      await at("/next");
    });

    it("processing clears the pending destination even for the next upload", async () => {
      await followLink();
      await page.$eval("#accepted", el => (el as HTMLButtonElement).click());
      await closed();
      await page.click("#send");
      await page.waitForSelector(hint);
      expect(await page.$(question + "[data-open]")).toBeNull();
      await page.click("#fail");
    });

    it("asks before reload until the transfer fails", async () => {
      await page.click("#send");
      const warning = new Promise<string>(resolve => page.once("dialog", async dialog => {
        await dialog.dismiss();
        resolve(dialog.type());
      }));
      await page.evaluate(() => location.reload());
      expect(await warning).toBe("beforeunload");
      await page.click("#fail");
      await page.reload();
      await page.waitForSelector("#send");
    });

    const historyState = () => page.evaluate(() => {
      const nav = (window as unknown as { navigation: { currentEntry: { index: number }; entries(): { key: string; url: string }[] } }).navigation;
      return { index: nav.currentEntry.index, entries: nav.entries().map(entry => [entry.key, entry.url]) };
    });

    it.each(["back", "forward"] as const)("can confirm %s without replacing history entries", async direction => {
      await page.evaluate(() => {
        for (const path of ["/upload", "/later"]) history.pushState({}, "", path);
        history.back();
      });
      await at("/upload");
      const start = await historyState();
      const back = direction === "back";
      const target = back ? "/" : "/later";
      const move = (delta: number) => page.evaluate(n => n < 0 ? history.back() : history.forward(), delta);
      const step = back ? -1 : 1;
      await page.click("#send");
      await move(step);
      await asked();
      expect(await historyState()).toEqual(start);
      await page.click(confirm);
      await at(target);
      const end = { ...start, index: start.index + step };
      expect(await historyState()).toEqual(end);
      await move(-step);
      await at("/upload");
      expect(await historyState()).toEqual(start);
      await move(step);
      await at(target);
      expect(await historyState()).toEqual(end);
    });
  });
});
