import assert from "node:assert/strict";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";

test("Back restores the initial guide tab when the address had no fragment", { timeout: 90_000 }, async t => {
  const { browser, publicUrl } = await startClientHarness(t, "");
  const page = await browser.newPage();
  const guide = publicUrl + "/for-agents";
  await openPage(page, guide);
  await page.locator("#tab-cli").click();
  await page.waitForSelector("#cli:not([hidden])");
  await page.goBack();
  assert.equal(page.url(), guide);
  await page.waitForSelector("#agent:not([hidden])", { timeout: 3000 });
  assert.equal(await page.$eval("#tab-agent", tab => tab.getAttribute("aria-selected")), "true");
});
