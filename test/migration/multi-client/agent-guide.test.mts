import assert from "node:assert/strict";
import test from "node:test";
import { mountPath, openPage, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of process.env.RESLOPE_MULTI_CLIENT_URL ? [""] : ["", "/migration"]) {
  test(`Agent setup and publishing reference at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    const { publicUrl, browser } = await startClientHarness(t, mount);
    const path = mountPath(publicUrl);
    const page = await browser.newPage();
    page.setDefaultTimeout(8_000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "clipboard", { value: { async writeText(text: string) { window.copied = text; } } }));
    const guide = publicUrl + "/for-agents";
    // Older links name a tab. All three are on the one page now.
    const response = await openPage(page, guide + "#cli");
    assert.match(await response.text(), /Give your agent this prompt/);
    for (const id of ["agent", "mcp", "cli"]) assert.ok(await page.$("#" + id), id);
    const prompt = await page.$eval("#agent code", el => el.textContent);
    assert.ok(prompt.includes(guide + ".md"));
    await page.locator("#agent .command button").click();
    await page.waitForFunction(text => window.copied === text, {}, prompt);
    assert.equal(await page.$eval("#mcp code", el => el.textContent), publicUrl + "/mcp");
    await page.locator("#mcp .command button").click();
    await page.waitForFunction(text => window.copied === text, {}, publicUrl + "/mcp");
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error("The clipboard is blocked"); }; });
    await page.locator("#mcp .command button").click();
    await page.waitForSelector("#mcp [role=alert]");
    await page.click("#cli a");
    await page.waitForSelector("article.prose h2");
    assert.equal(page.url(), guide + "/reference");
    assert.equal(await page.$eval("article.prose", el => el.textContent.includes("/api/")), true);
    assert.equal(await page.$eval("#install-skill a", el => (el as HTMLAnchorElement).href), guide + "/skill.zip");
    await openPage(page, guide + "#install-skill");
    await page.waitForFunction(expected => location.href === expected, {}, guide + "/reference#install-skill");
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: path + "/for-agents" }));
    const owner = "button[name=account][value=owner]";
    await page.waitForSelector(owner);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(owner)]);
    await settleWelcome(page);
    await page.waitForSelector('a[aria-current=page][href$="/for-agents"]', { visible: true });
    await openPage(page, guide + "?lang=zh-CN");
    assert.equal(await page.$eval("html", el => el.lang), "en");
    assert.equal(await page.$eval("main h1", el => el.textContent), "Connect an agent");
  });
}
