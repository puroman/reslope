import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch({
  executablePath: process.env.E2E_CHROME,
  args: process.env.E2E_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
});
try {
  for (const [width, height, theme] of [[1440, 940, "light"], [390, 844, "dark"], [320, 720, "light"]]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (!r.url().startsWith("file:")) errors.push(r.url());
    });
    await page.setViewport({ width, height });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
    await page.goto(new URL("public/index.html", import.meta.url).href);
    const inspect = async () => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
    };
    await inspect();
    assert(await page.evaluate(() => [...document.links].every(a =>
      a.protocol === "https:" || a.hasAttribute("download") || (a.hash && document.getElementById(a.hash.slice(1))))));
    if (process.env.CAPTURES) {
      await page.screenshot({ path: process.env.CAPTURES + "/" + width + ".png", fullPage: true });
    }
    await page.focus("#next");
    for (const expected of ["Private", "Maya can comment", "Version 2", "Draft"]) {
      await page.keyboard.press("Enter");
      assert((await page.$eval("#demo", el => el.innerText)).includes(expected));
      await inspect();
    }
    await page.click("#copy");
    assert.match(await page.$eval("#copy", el => el.textContent), /Copied|Selected/);
    const sample = await page.$eval("a[download]", a => a.href);
    await page.goto(sample);
    assert.equal(await page.$$eval("meter", meters => meters.slice(-2).reduce((sum, m) => sum + m.value, 0)), 1340);
    await inspect();
    await page.close();
  }
} finally {
  await browser.close();
}
