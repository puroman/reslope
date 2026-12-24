import type { Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { recordedApi, type Call } from "./fixtures/recorded-api";
import { openScreen } from "./fixtures/screen";

const list = (call: Call) => call.path === "/api/v1/uploads/jobs";
const submit = (call: Call) => call.path === "/api/v1/me/adopt" && call.method === "POST";
const receipt = "reslope:upload-read:/:sam";
const row = '[data-job-id="ver_one"]';

describe.skipIf(!process.env.E2E_CHROME)("Account tasks and ownership", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  let account: string | null, status: string, claimed: boolean;
  const api = recordedApi(call => {
    if (list(call)) return [200, { jobs: [{
      versionId: "ver_one", status, title: "Research notes", stage: status, attempts: 1,
      generation: "first", processedFiles: 3, totalFiles: 5, retryable: true, expiresAt: Date.now() + 60000,
      result: status === "completed" ? { slug: "notes", editToken: "synthetic" } : undefined,
    }] }];
    if (submit(call)) { claimed = true; return [200, { adopted: 1 }]; }
    if (call.path === "/api/v1/me/adopt") return [200, { sites: claimed ? [] : [{ id: "site_draft", slug: "draft", title: "Browser draft" }] }];
    if (call.path === "/api/v1/me/sharing/preferences") return [200, { defaultTenant: { name: "Studio", id: "studio", disabledAt: null } }];
    if (call.path === "/api/v1/auth/me") return [200, { user: account ? { id: account } : null }];
    if (call.path === "/api/v1/tenants") return [200, { tenants: [] }];
    return [200, { hasUnread: false }];
  }, () => { account = "sam"; status = "processing"; claimed = false; });

  beforeAll(async () => { screen = await openScreen("test/fixtures/account-jobs.tsx", api.handle); }, 60000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(12000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(screen.origin + "/blank", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => localStorage.clear());
  });
  afterEach(async () => { await page.close(); });
  const open = (path = "/account?tab=uploads") => page.goto(screen.origin + path);
  const poll = () => page.evaluate(() => { window.dispatchEvent(new Event("package-job-submitted")); });
  const read = () => page.evaluate(key => localStorage.getItem(key), receipt);
  // Headless shell can keep background pages visible even when another tab has focus.
  const visibility = (state: "hidden" | "visible") => page.evaluate(value => {
    Object.defineProperties(document, {
      visibilityState: { value, configurable: true },
      hidden: { value: value === "hidden", configurable: true },
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  const change = async () => {
    const check = api.hold(call => call.path === "/api/v1/auth/me");
    await page.evaluate(key => window.dispatchEvent(new StorageEvent("storage", { key })), AUTH_CHANGE_KEY);
    await check.arrived;
    return check;
  };

  it("consumes the welcome mark in the router before a filter copies the search", async () => {
    await open("/filter?welcome=2&q=example#results");
    await page.waitForSelector("[data-notice=welcome]");
    expect(page.url()).toBe(screen.origin + "/filter?q=example#results");
    await page.click("[data-notice=welcome]");
    await page.click("#root > button");
    await page.waitForFunction(() => location.search.includes("scope=owned"));
    expect(new URL(page.url()).search).toBe("?q=example&scope=owned");
    await page.reload();
    await page.waitForSelector(row);
    expect(await page.$("[data-notice=welcome]")).toBeNull();
  });

  it("leaves an offscreen completion unread until another tab views it", async () => {
    await open();
    await page.waitForSelector(row);
    const other = await screen.browser.newPage();
    try {
      await other.goto(screen.origin + "/account?tab=tokens");
      await visibility("hidden");
      status = "completed";
      await poll();
      await page.waitForSelector('[aria-label="Unread completed uploads"]');
      expect(await read()).toBeNull();
      await page.close();
      page = await screen.browser.newPage();
      await page.goto(screen.origin + "/account?tab=tokens");
      await page.waitForSelector('[aria-label="Unread completed uploads"]');
      await other.goto(screen.origin + "/account?tab=uploads");
      await other.bringToFront();
      await other.waitForFunction(key => Boolean(localStorage.getItem(key)), {}, receipt);
      await page.waitForFunction(() => !document.querySelector(".job-badge"), { polling: 50 });
      expect(JSON.parse((await read())!)).toEqual({ ver_one: "completed:1:first" });
    } finally { await other.close(); }
  });

  it("marks a wide failed upload as read on a narrow phone", async () => {
    await page.setViewport({ width: 320, height: 850 });
    status = "failed";
    await open();
    await page.waitForSelector(row + " button");
    const fraction = await page.$eval(row, el => el.closest(".ds-table-scroll")!.clientWidth / el.getBoundingClientRect().width);
    expect(fraction).toBeLessThan(0.5);
    await expect.poll(read, { timeout: 4000 }).toBe(JSON.stringify({ ver_one: "failed:1:first" }));
    expect(await page.$('[aria-label="Unread failed uploads"]')).toBeNull();
  });

  it("checks the current filter when a hidden tab becomes visible again", async () => {
    await open();
    await page.waitForSelector(row);
    await visibility("hidden");
    status = "failed";
    await poll();
    await page.waitForSelector(row + " button");
    const filter = (name: string) => page.click(`.ds-segment[aria-label="${name}"]`);
    await filter("Completed");
    await page.waitForSelector(row, { hidden: true });
    await visibility("visible");
    await page.waitForSelector('[aria-label="Unread failed uploads"]');
    expect(await read()).toBeNull();
    await filter("Failed");
    await page.waitForFunction(key => Boolean(localStorage.getItem(key)), {}, receipt);
    expect(JSON.parse((await read())!)).toEqual({ ver_one: "failed:1:first" });
  });

  it("shows the current task and recovery links beside the upload", async () => {
    status = "failed";
    await open("/hint");
    await page.waitForSelector(".package-upload-hint button");
    expect(await page.$eval(".package-upload-hint button", el => el.textContent)).toBe("Retry");
    expect(await page.$eval(".package-upload-title", el => el.textContent)).toBe("Research notes");
    status = "completed";
    await poll();
    await page.waitForSelector('.package-upload-hint a[href="/s/notes"]');
    expect(await page.$(".package-upload-hint button")).toBeNull();
    expect(await page.$('.package-upload-hint a[href="/account?tab=uploads"]')).not.toBeNull();
    expect(await read()).toBeNull();
  });

  it("finds work completed while closed and keeps the list through a failed read", async () => {
    await open();
    await page.waitForSelector(row);
    await page.close();
    status = "failed";
    page = await screen.browser.newPage();
    await open();
    await page.waitForSelector(row + " button");
    api.refuse(503, list);
    await poll();
    await page.waitForSelector("main [role=alert]");
    expect(await page.$eval(row, el => el.textContent)).toContain("Research notes");
    status = "completed";
    await poll();
    await page.waitForSelector(row + ' a[href="/s/notes"]');
    expect(await page.$("main [role=alert]")).toBeNull();
  });

  it("drops a delayed job result before saving its edit token after another tab signs out", async () => {
    await open();
    await page.waitForSelector(row);
    const slow = api.hold(list);
    await poll();
    await slow.arrived;
    const check = await change();
    try {
      status = "completed";
      account = null;
      slow.release();
      await page.waitForFunction(() => document.querySelector(".session-guard")?.getAttribute("data-state") === "checking");
      await page.waitForFunction(() => !document.querySelector("[data-job-id]") || localStorage.getItem("sites:editToken:notes"));
      expect(await page.evaluate(() => localStorage.getItem("sites:editToken:notes"))).toBeNull();
      expect(await page.$(row)).toBeNull();
    } finally { account = "sam"; check.release(); }
  });

  it("clears the settings count after the last browser artifact is claimed", async () => {
    await open("/me/claim");
    const badge = 'a[href="/me/claim"] .ds-count';
    await page.waitForSelector(badge);
    expect(await page.$eval(badge, el => el.textContent)).toBe("1");
    await page.waitForSelector(".claim-submit");
    await page.click(".claim-submit");
    await page.waitForSelector(".claim-success");
    await expect.poll(() => page.$$eval(badge, items => items.map(item => item.textContent)), { timeout: 4000 }).toEqual([]);
    expect(await page.$('a[href="/me/claim"]')).not.toBeNull();
  });

  it("submits a claim only once even when pressed twice in the same turn", async () => {
    await open("/me/claim");
    await page.waitForSelector(".claim-submit");
    const slow = api.hold(submit);
    try {
      await page.$eval(".claim-submit", button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
      await slow.arrived;
    } finally { slow.release(); }
    await page.waitForSelector(".claim-success");
    expect(api.calls.filter(submit)).toHaveLength(1);
    expect(api.calls.find(submit)?.body).toEqual({ tenantId: "studio", accountId: "sam", siteIds: ["site_draft"] });
  });

  it("explains why a stale claim could not be submitted", async () => {
    await open("/me/claim");
    await page.waitForSelector(".claim-submit");
    api.refuse(409, submit);
    await page.click(".claim-submit");
    await page.waitForSelector(".claim-artifacts [role=alert]");
    expect(await page.$eval(".claim-artifacts [role=alert]", el => el.textContent)).toContain("account");
    expect(await page.$(".claim-success")).toBeNull();
  });

  it("ignores a claim reply received after a different member signs in", async () => {
    await open("/me/claim");
    await page.waitForSelector(".claim-submit");
    const slow = api.hold(submit);
    await page.click(".claim-submit");
    await slow.arrived;
    const check = await change();
    try {
      account = "other";
      slow.release();
      await page.waitForFunction(() => !document.querySelector(".claim-submit") || document.querySelector(".claim-success"));
      expect(await page.$(".claim-success")).toBeNull();
    } finally { account = "sam"; check.release(); }
  });
});
