import { mkdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { discussionApi } from "./discussion-api";
import { openScreen } from "./screen";

const NOW = Date.UTC(2026, 0, 15, 12);

/** Serves a real discussion screen with the in-memory API and opens a fresh page for every test. `first` may answer a request itself. */
export function discussionBrowser(entry = "test/fixtures/discussion-screen.tsx", first?: (request: IncomingMessage, response: ServerResponse) => boolean) {
  const api = discussionApi(NOW);
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => { screen = await openScreen(entry, async (request, response) => { if (!first?.(request, response)) await api.handle(request, response); }); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewport({ width: 1280, height: 800 });
    await page.emulateTimezone("UTC");
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    // Lets a test reach the next poll without waiting for it: focus counts as a return after a long pause.
    await page.evaluateOnNewDocument((now, started) => {
      let ahead = 0;
      // Runs on through a reload, as a real clock does.
      Date.now = () => Math.round(now + performance.timeOrigin + performance.now() - started + ahead);
      Object.assign(window, { comeBack: () => { ahead += 200_000; window.dispatchEvent(new Event("focus")); } });
    }, NOW, performance.timeOrigin + performance.now());
  });

  const visit = (query = "") => page.goto(screen.origin + "/?comments=all" + query);

  return {
    api, now: NOW,
    page: () => page,
    origin: () => screen.origin,
    visit,
    /** Opens the artifact with the discussions closed. */
    arrive: (query = "") => page.goto(screen.origin + "/?" + query),
    async open(query = "") {
      await visit(query);
      await page.waitForSelector(".comment-tabs");
    },
    /** Shows one of the views of the panel. */
    show: (view: "Open" | "Resolved" | "Activity") => page.locator(`.comment-tabs ::-p-text(${view})`).click(),
    /** Lets a test show a keyboard of this height, which the browser itself only has on a phone. Call before the visit. */
    async withKeyboard() {
      await page.evaluateOnNewDocument(() => {
        let taken = 0;
        const area = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, scale: 1 });
        Object.defineProperties(area, { height: { get: () => innerHeight - taken }, width: { get: () => innerWidth } });
        Object.defineProperty(window, "visualViewport", { value: area });
        Object.assign(window, { showKeyboard: (height: number) => { taken = height; area.dispatchEvent(new Event("resize")); } });
      });
      return (height: number) => page.evaluate(height => (window as unknown as { showKeyboard(height: number): void }).showKeyboard(height), height);
    },
    /** Sends the text of the box in use. */
    send: () => page.locator('.comment-composer[data-active] button[type="submit"]').click(),
    /** What the page does every minute happens every second in this test. */
    hurried: () => page.evaluateOnNewDocument(() => {
      for (const name of ["setTimeout", "setInterval"] as const) {
        const real = window[name] as (run: TimerHandler, ms?: number, ...rest: unknown[]) => number;
        Object.assign(window, { [name]: (run: TimerHandler, ms = 0, ...rest: unknown[]) => real(run, ms === 60_000 ? 1000 : ms, ...rest) });
      }
    }),
    comeBack: () => page.evaluate(() => (window as unknown as { comeBack(): void }).comeBack()),
    rows: () => page.$$eval(".comment-summary .comment-summary-body", items => items.map(item => item.textContent)),
    text: (selector: string) => page.$eval(selector, node => node.textContent),
    press: (label: string) => page.locator(`::-p-xpath(//div[@id="root"]//button[normalize-space(.)="${label}"])`).click(),
    focused: () => page.evaluate(() => {
      const node = document.activeElement;
      return node === document.body ? "body" : node?.getAttribute("aria-label") || node?.className || node?.tagName;
    }),
    showsRow: (body: string) => page.waitForFunction(wanted =>
      [...document.querySelectorAll(".comment-summary-body")].some(node => node.textContent === wanted), {}, body),
    painted: () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))),
    /** Runs the scene in both themes at desktop and phone width; shot() saves each state into the folder. */
    async photograph(folder: string, scene: (shot: (name: string) => Promise<void>, width: number) => Promise<void>) {
      mkdirSync(folder, { recursive: true });
      for (const theme of ["light", "dark"]) for (const width of [1280, 390]) {
        api.reset();
        await page.setViewport({ width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1 });
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
        await scene(async name => {
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => setTimeout(resolve, 150));
            document.getAnimations().forEach(animation => animation.finish());
          });
          await page.screenshot({ path: `${folder}/${name}-${width}-${theme}.png` as `${string}.png` });
        }, width);
      }
    },
  };
}
