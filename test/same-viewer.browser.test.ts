import { createHash } from "node:crypto";
import type { Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recordedApi, type Call } from "./fixtures/recorded-api";
import { openScreen } from "./fixtures/screen";

const who = (call: Call) => call.path === "/api/v1/auth/me";

describe.skipIf(!process.env.E2E_CHROME)("A page that was opened for one person", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page, account: string | null, status: number, loads: number;
  /** The account and the extra header of each request that changes something, as the server got them. */
  const writes: [string | undefined, string | undefined][] = [];
  const api = recordedApi(call => who(call) ? [200, { isAdmin: false, oidcEnabled: true, user: account ? { id: account, displayName: account, email: null } : null, identityDigest: account && createHash("sha256").update(account).digest("hex") }] : [status, {}],
    () => { account = "sam"; status = 401; writes.length = 0; });
  const read = () => page.evaluate(() => (window as unknown as { read(): Promise<number> }).read());

  beforeAll(async () => { screen = await openScreen("test/fixtures/same-viewer.tsx", (request, response) => {
    const { "reslope-account": named, "x-kept": kept } = request.headers;
    if (request.method !== "GET") writes.push([named, kept].map(value => value as string | undefined) as [string?, string?] as [string | undefined, string | undefined]);
    return api.handle(request, response);
  }); }, 60000);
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

  const send = (name: "save" | "saveJson") => page.evaluate(key => (window as unknown as Record<string, () => Promise<number>>)[key](), name).catch(() => 401);

  it("names that person in what it saves, and loads again when the server refuses it", async () => {
    status = 200;
    expect([await send("save"), await send("saveJson")]).toEqual([200, 200]);
    expect(writes).toEqual([["sam", "1"], ["sam", undefined]]);
    [status, account] = [401, "ana"];
    const loaded = page.waitForNavigation({ timeout: 5000 });
    await send("save");
    await loaded;
  });

  it("saves nothing for somebody else in the library either, before the check has an answer", async () => {
    status = 200;
    await page.goto(screen.origin + "/library");
    await expect.poll(async () => { await send("save"); return writes.at(-1); }).toEqual(["sam", "1"]);
    account = "ana";
    const check = api.hold(who);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await check.arrived;
    await send("saveJson");
    expect(writes.at(-1)).toEqual(["sam", undefined]);
    const loaded = page.waitForNavigation({ timeout: 5000 });
    check.release();
    await loaded;
  });

  it("follows a sign-out and the next sign-in within seconds", async () => {
    await page.goto(screen.origin + "/folder");
    const shown = (name: string) => page.waitForFunction(expected => document.querySelector("#who")?.textContent === expected, { timeout: 5000 }, name);
    await shown("sam");
    for (const [next, name] of [[null, "visitor"], ["ana", "ana"]] as const) {
      account = next;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await shown(name);
    }
  });

  it.each([["a page for somebody else", "/library", "ana"], ["the sign-in page", "/landing", "sam"]])(
    "does not reload for ever when the server keeps sending %s", async (_, address, now) => {
      account = now;
      await page.goto(screen.origin + address);
      await expect.poll(() => loads).toBe(2);
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
      expect(loads).toBe(2);
      if (address === "/library") expect(await page.$eval("[role=alert]", el => el.textContent)).toContain("Could not check who is signed in.");
    });
});
