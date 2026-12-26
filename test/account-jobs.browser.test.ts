import type { Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { recordedApi, type Call } from "./fixtures/recorded-api";
import { openScreen } from "./fixtures/screen";

const policy = { audience: "tenant", comments: true };
const list = (call: Call) => call.path === "/api/v1/uploads/jobs";
const submit = (call: Call) => call.path === "/api/v1/me/adopt" && call.method === "POST";
const row = '[data-job-id="ver_one"]';

describe.skipIf(!process.env.E2E_CHROME)("Account tasks and ownership", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  let account: string | null, status: string, claimed: boolean, tokens: object[];
  const api = recordedApi(call => {
    const job = {
      versionId: "ver_one", status, title: "Research notes", stage: status, attempts: 1,
      generation: "first", processedFiles: 3, totalFiles: 5, retryable: true, expiresAt: Date.now() + 60000,
      result: status === "completed" ? { slug: "notes" } : undefined,
    };
    if (list(call)) return [200, { jobs: [job] }];
    if (call.path.endsWith("/retry")) return [200, job];
    if (submit(call)) { claimed = true; return [200, { adopted: 1 }]; }
    if (call.path === "/api/v1/me/adopt") return [200, { sites: claimed ? [] : [{ id: "site_draft", slug: "draft", title: "Browser draft" }] }];
    if (call.path === "/api/v1/me/sharing/preferences") return [200, { defaultTenant: { name: "Studio", id: "studio", disabledAt: null }, tenants: [], policy, tenantPolicy: policy, inherited: true }];
    if (call.path === "/api/v1/auth/me") return [200, { user: account ? { id: account } : null }];
    if (call.path === "/api/v1/me/sharing/scopes") return [200, { enabled: false }];
    if (call.path === "/api/v1/me/sharing/summary") return [200, { sharedFolders: [], allShared: false }];
    if (call.path === "/api/v1/me/tokens") return [200, { tokens }];
    if (call.path === "/api/v1/me/connections") return [200, { connections: [] }];
    if (call.path === "/api/v1/me/folders") return [200, { folders: [] }];
    if (call.path === "/api/v1/tenants") return [200, { tenants: [] }];
    return [200, { hasUnread: false }];
  }, () => { account = "sam"; status = "processing"; claimed = false; tokens = []; });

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
    await page.waitForSelector("#apps");
    expect(await page.$("[data-notice=welcome]")).toBeNull();
  });

  it.each([[320, 16, true], [320, 32, false], [402, 32, false], [1280, 32, true]])("keeps the name of a token readable at %i px with a font of %i px", async (width, fontSize, beside) => {
    tokens = [{ id: "laptop", name: "Command line on my laptop", createdAt: 1000, lastUsedAt: null, access: "full" }];
    await page.setViewport({ width, height: 800, hasTouch: width < 500, isMobile: width < 500 });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: fontSize } });
    await open();
    await page.waitForSelector('[aria-label="Revoke “Command line on my laptop”"]');
    const [title, revoke] = await page.$eval("#apps .ds-row", row => [".ds-row-title", "button"].map(part => {
      const { left, right, top, bottom } = row.querySelector(part)!.getBoundingClientRect(); return { left, right, top, bottom };
    }));
    expect([revoke.left > title.right, revoke.top > title.bottom]).toEqual([beside, !beside]);
    const lines = await page.$eval("#apps .ds-row-title", node => { const range = document.createRange(); range.selectNodeContents(node); return new Set([...range.getClientRects()].map(box => Math.round(box.top))).size; });
    expect(lines).toBeLessThanOrEqual(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

  it("shows the current task and recovery links beside the upload", async () => {
    status = "failed";
    await open("/hint");
    await page.waitForSelector(".package-upload-hint button");
    expect(await page.$eval(".package-upload-hint button", el => el.textContent)).toBe("Try again");
    expect(await page.$eval(".package-upload-title", el => el.textContent)).toBe("Research notes");
    status = "completed";
    await poll();
    await page.waitForSelector('.package-upload-hint a[href="/s/notes"]');
    expect(await page.$(".package-upload-hint button")).toBeNull();
  });

  it("lists only failed uploads, keeps them through a failed read and shows how a retry ends", async () => {
    await open();
    await page.waitForSelector("#apps");
    expect(await page.$("#uploads")).toBeNull();
    status = "failed";
    await poll();
    await page.waitForSelector(row + " button");
    api.refuse(503, list);
    await poll();
    await page.waitForFunction(() => document.querySelector("main [role=alert]")?.textContent.includes("Could not load some settings."));
    expect(await page.$eval(row, el => el.textContent)).toContain("Research notes");
    status = "processing";
    await page.click(row + " button");
    await page.waitForFunction(selector => !document.querySelector(selector + " button"), {}, row);
    status = "completed";
    await poll();
    await page.waitForSelector(row + ' a[href="/s/notes"]');
    expect(await page.$("main [role=alert]")).toBeNull();
  });

  it("drops a delayed job result after another tab signs out", async () => {
    status = "failed";
    await open();
    await page.waitForSelector(row);
    const slow = api.hold(list);
    await poll();
    await slow.arrived;
    const check = await change();
    try {
      account = null;
      slow.release();
// The names of folders beside it belong to the account too.
      await page.waitForFunction(() => !document.querySelector("#feed-filters"));
      await page.waitForFunction(() => !document.querySelector("[data-job-id]"));
      expect(await page.$(row)).toBeNull();
    } finally { account = "sam"; check.release(); }
  });

  it("submits a claim only once even when pressed twice in the same turn", async () => {
    await open("/account?tab=claim");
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
    await open("/account?tab=claim");
    await page.waitForSelector(".claim-submit");
    api.refuse(409, submit);
    await page.click(".claim-submit");
    await page.waitForSelector("#browser [role=alert]");
    expect(await page.$eval("#browser [role=alert]", el => el.textContent)).toContain("account");
    expect(await page.$(".claim-success")).toBeNull();
  });

  it("ignores a claim reply received after a different member signs in", async () => {
    await open("/account?tab=claim");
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
