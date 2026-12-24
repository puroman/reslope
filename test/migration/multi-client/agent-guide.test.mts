import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mountPath, openPage, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of process.env.RESLOPE_MULTI_CLIENT_URL ? [""] : ["", "/migration"]) {
  test(`Agent setup and publishing reference at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    const { publicUrl, browser } = await startClientHarness(t, mount);
    const path = mountPath(publicUrl);
    const page = await browser.newPage();
    page.setDefaultTimeout(8_000);
    await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "clipboard", { value: { async writeText(text: string) { window.copied = text; } } }));
    const guide = publicUrl + "/for-agents";
    const tokenForm = "#mcp form.token-create";
    const response = await openPage(page, guide + "#cli");
    assert.match(await response.text(), /Let agents publish, find and update work/);
    await page.waitForSelector("#cli:not([hidden])");
    const markdown = await page.$eval(".guide-links a[target='_blank']", link => link.href);
    assert.equal(markdown, guide + ".md");
    assert.ok((await page.$eval("#agent code", el => el.textContent)).includes(markdown));
    await page.click("#tab-agent");
    await page.locator("#agent .command button").click();
    await page.waitForFunction(() => window.copied && window.copied === document.querySelector("#agent code")!.textContent);
    await page.click("#tab-cli");
    await page.click("#cli .connection-install summary");
    assert.equal(await page.$eval("#cli .connection-install", el => (el as HTMLDetailsElement).open), true);
    await page.click("#cli .connection-auth button:last-child");
    assert.equal(await page.$eval("#cli .connection-auth button:last-child", el => el.getAttribute("aria-pressed")), "true");
    await page.focus("#tab-cli");
    await page.keyboard.press("ArrowRight");
    await page.waitForSelector("#mcp:not([hidden])");
    assert.equal(new URL(page.url()).hash, "#mcp");
    assert.equal(await page.$eval("#mcp .command code", el => el.textContent), publicUrl + "/mcp");
    await page.click("#mcp .connection-auth button:last-child");
    assert.equal(await page.$(tokenForm), null);
    assert.equal(await page.$eval("#mcp-access-token", el => (el as HTMLInputElement).value.length), 0);
    assert.equal(await page.$eval("#mcp a[href*='tab=tokens']", el => el.pathname), path + "/account");
    await page.click("#mcp .connection-capabilities summary");
    const manifest = JSON.parse(readFileSync(new URL("../../../cli/src/mcp-tools.json", import.meta.url), "utf8"));
    const names = await page.$$eval(".connection-tools dt", nodes => nodes.map(node => node.textContent));
    assert.deepEqual(names, manifest.tools.map((tool: any) => tool.name));
    await page.click('.guide-links a[href="#install-skill"]');
    assert.equal(await page.$eval("#install-skill", el => (el as HTMLDetailsElement).open), true);
    assert.equal(await page.$eval("#install-skill a", el => el.href), guide + "/skill.zip");
    await page.click("#full-guide a");
    await page.waitForSelector("article.prose h2");
    assert.equal(page.url(), guide + "/reference");
    assert.equal(await page.$eval("article.prose", el => el.textContent.includes("/api/")), true);
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: path + "/for-agents" }));
    const owner = "button[name=account][value=owner]";
    await page.waitForSelector(owner);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(owner)]);
    await settleWelcome(page);
    await page.locator("#tab-mcp").click();
    await page.locator("#mcp:not([hidden]) .connection-auth button:last-child").click();
    await page.waitForSelector(tokenForm, { visible: true });
    assert.equal(await page.$eval(tokenForm + " button[type=submit]", el => (el as HTMLButtonElement).disabled), true);
    const name = "Agent guide " + randomUUID();
    await page.type(tokenForm + " input", name);
    await page.locator(tokenForm + " button[type=submit]").click();
    try {
      await page.waitForFunction(() => (document.querySelector("#mcp-access-token") as HTMLInputElement)?.value.length > 0);
      const usable = await page.evaluate(async path => {
        const token = (document.querySelector("#mcp-access-token")! as HTMLInputElement).value;
        const response = await fetch(path + "/api/v1/auth/me", { credentials: "omit", headers: { authorization: "Bearer " + token } });
        return response.ok && Boolean((await response.json()).user);
      }, path);
      assert.equal(usable, true, "the token printed by the form authenticates independently");
      const copyToken = '#mcp button[aria-label="Copy token"]';
      await page.click(copyToken);
      await page.waitForFunction(() => window.copied === (document.querySelector("#mcp-access-token")! as HTMLInputElement).value);
      await page.click('#mcp button[aria-label="Copy configuration"]');
      const complete = await page.waitForFunction(() => window.copied.startsWith("{") && JSON.stringify(Object.values(JSON.parse(window.copied).mcpServers)
        .map(({ url, headers }: any) => [url, headers.Authorization === "Bearer " + (document.querySelector("#mcp-access-token")! as HTMLInputElement).value])));
      assert.deepEqual(JSON.parse(await complete.jsonValue()), [[publicUrl + "/mcp", true]]);
      await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error("The clipboard is blocked"); }; });
      await page.click(copyToken);
      await page.waitForSelector("#mcp .connection-token-value ~ [role=alert]");
    } finally {
      const revoked = await page.evaluate(async (path, name) => {
        const list = await fetch(path + "/api/v1/me/tokens");
        const own = (await list.json()).tokens.find((token: any) => token.name === name);
        if (!own) return false;
        return (await fetch(path + "/api/v1/me/tokens/" + encodeURIComponent(own.id), { method: "DELETE" })).ok;
      }, path, name);
      assert.equal(revoked, true);
    }
    assert.equal(await page.evaluate(async path => {
      const token = (document.querySelector("#mcp-access-token")! as HTMLInputElement).value;
      return (await fetch(path + "/api/v1/auth/me", { credentials: "omit", headers: { authorization: "Bearer " + token } })).status;
    }, path), 401);
    await openPage(page, guide + "?lang=zh-CN");
    assert.equal(await page.$eval("html", el => el.lang), "en");
    assert.equal(await page.$eval("main h1", el => el.textContent), "Let agents publish, find and update work");
  });
}
