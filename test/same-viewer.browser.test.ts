import type { Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recordedApi, type Call } from "./fixtures/recorded-api";
import { openScreen } from "./fixtures/screen";

const who = (call: Call) => call.path === "/api/v1/auth/me";

describe.skipIf(!process.env.E2E_CHROME)("A page that was opened for one person", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page, account: string | null, status: number, loads: number;
  const api = recordedApi(call => who(call) ? [200, { user: account ? { id: account } : null }] : [status, {}],
    () => { account = "sam"; status = 401; });
  const read = () => page.evaluate(() => (window as unknown as { read(): Promise<number> }).read());

  beforeAll(async () => { screen = await openScreen("test/fixtures/same-viewer.tsx", api.handle); }, 60000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    page = await screen.browser.newPage();
    await page.goto(screen.origin);
    await page.waitForFunction(() => "read" in window);
    loads = 0;
    page.on("load", () => { loads++; });
  });
  afterEach(async () => { await page.close(); });

  it.each([["the session ended", null], ["somebody else signed in", "ana"]])("loads again by itself when a request is refused because %s", async (_, now) => {
    account = now;
    const loaded = page.waitForNavigation({ timeout: 5000 });
    expect(await read().catch(() => 401)).toBe(401);
    await loaded;
  });

  it.each([["is refused although the same person is signed in", 401, "sam", 1], ["fails for another reason", 403, null, 0]])(
    "stays when a request %s", async (_, answer, now, looks) => {
      [status, account] = [answer, now];
      const before = api.calls.filter(who).length;
      expect(await read()).toBe(answer);
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
      expect([loads, api.calls.filter(who).length - before]).toEqual([0, looks]);
    });
});
