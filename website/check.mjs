import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const sets = [
  ["artifacts", "from any agent.", ["Porto", "Census", "Reads", "Studio"]],
  ["slide decks", "ready to share.", ["Orbit", "Story", "Trek", "Anemone"]],
  ["tasks", "in order.", ["Launch", "Sprint 4", "Board", "Party"]],
  ["docs", "easy to find.", ["Release", "Walks", "Runbook", "Brief"]],
  ["apps", "a link away.", ["Tint", "Bake", "Frame", "Rally"]],
  ["client work", "in one place.", ["Via", "Loop", "Etna", "Press"]],
  ["tools", "on hand.", ["Visits", "Budget", "Inbox", "Display"]],
  ["work", "on your server.", ["Traffic", "Shift", "Stock", "Type lab"]],
];
const browser = await puppeteer.launch({
  executablePath: process.env.E2E_CHROME,
  args: process.env.E2E_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
});
try {
  for (const [width, height] of [[1440, 940], [768, 1024], [390, 844], [320, 720]]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("requestfailed", r => errors.push(r.url()));
    page.on("request", r => {
      if (!r.url().startsWith("file:")) errors.push(r.url());
    });
    const rejectClipboard = width === 320;
    await page.evaluateOnNewDocument(reject => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          async writeText(value) {
            if (reject) throw new Error("Clipboard denied");
            window.copied = value;
          },
        },
      });
    }, rejectClipboard);
    await page.setViewport({ width, height });
    await page.emulateMediaFeatures([
      { name: "prefers-color-scheme", value: width === 390 ? "dark" : "light" },
      { name: "prefers-reduced-motion", value: width === 1440 ? "no-preference" : "reduce" },
    ]);
    await page.goto(new URL("public/index.html", import.meta.url).href);
    await page.evaluate(() => document.fonts.ready);
    const inspect = async () => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
    };
    const read = selector => page.$eval(selector, el => el.textContent);
    const press = async selector => {
      await page.focus(selector);
      await page.keyboard.press("Enter");
    };
    await inspect();
    assert.equal(await read("#term"), "artifacts");
    assert(await page.evaluate(() => [...document.links].every(a =>
      a.protocol === "https:" || a.hasAttribute("download") || (a.hash && document.getElementById(a.hash.slice(1))))));
    assert.equal(await page.$eval("#pause", el => el.ariaLabel),
      width === 1440 ? "Pause changing words" : "Play changing words");
    if (process.env.CAPTURES) {
      await page.screenshot({ path: process.env.CAPTURES + "/" + width + ".png", fullPage: true });
    }
    await press("#pause");
    assert.equal(await page.$eval("#pause", el => el.ariaLabel),
      width === 1440 ? "Play changing words" : "Pause changing words");
    await press("#pause");
    const addresses = new Set();
    const intro = () => page.$eval(".intro", el => el.offsetTop);
    const initialTop = await intro();
    assert.equal(await page.$eval("[data-copy]", el => el.getAttribute("aria-describedby")), "paste");
    assert(await page.$eval("#paste", el => el.offsetHeight > 0));
    assert.match(await read("#start"), /OpenID Connect/);
    const access = await read("#agents");
    assert.match(access, /files, comments and versions you’ve shared/);
    assert.match(access, /Your chats stay in the tools you use/);
    assert.match(access, /You approve sign-in/);
    assert.match(access, /apps are in preview/);
    const guides = await page.$$eval("#agents a", links => links.map(link => link.href));
    for (const suffix of ["/cli", "/docs/MCP.md", "/apps/desktop", "/apps/mobile"]) {
      assert(guides.some(href => href.endsWith(suffix)));
    }
    assert(await page.$eval("#feedback", el =>
      el.getAttribute("role") === "status" && getComputedStyle(el).display !== "none"));
    for (const [index, [word, ending, titles]] of sets.entries()) {
      assert.equal(await read("#hint-word"), word);
      assert.equal(await read("#set-number"), (index + 1) + " / " + sets.length);
      assert.equal(await read("#term"), word);
      assert.equal(await read("#landing"), ending);
      assert.equal(await page.$eval("#headline", el => el.ariaLabel), "All your " + word + ", " + ending);
      assert.equal(await intro(), initialTop);
      await inspect();
      assert.deepEqual(await page.$$eval(".piece", els => els.map(el => el.ariaLabel)),
        titles.map(title => "Open " + title));
      await press(".piece");
      assert(await page.$eval("#peek", dialog =>
        ["altKey", "ctrlKey", "metaKey", "shiftKey"].every(key =>
          dialog.dispatchEvent(new KeyboardEvent("keydown", {
            key: "ArrowRight", [key]: true, cancelable: true, bubbles: true,
          })))));
      for (const title of titles) {
        assert.equal(await read("#dt"), title);
        addresses.add(await read("#address"));
        const fact = await read("#fact");
        const metric = await read("#widget");
        const face = await page.$("#face");
        const before = width === 390 ? await face.screenshot() : null;
        await press("#edit");
        assert.notEqual(await read("#fact"), fact);
        assert.notEqual(await read("#widget"), metric);
        if (before) assert.notDeepEqual(await face.screenshot(), before, title + " illustration did not change");
        assert(await page.$eval("#face", el => el.classList.contains("changed")));
        await press("#edit");
        assert.equal(await read("#fact"), fact);
        await page.keyboard.press("ArrowRight");
      }
      await page.keyboard.press("Escape");
      assert(await page.evaluate(() => document.activeElement === document.querySelector(".piece")));
      await press(word === "artifacts" ? "#swap" : "#step");
    }
    assert.equal(addresses.size, 32);
    assert.equal(await read("#term"), "artifacts");
    assert.equal(await page.$eval("#pause", el => el.ariaLabel), "Play changing words");
    await press(".piece");
    await press("#edit");
    await press("#close");
    for (const _ of sets) await press("#step");
    await press(".piece");
    assert.equal(await read("#widget"), "09:40");
    await press("#prev");
    assert.equal(await read("#dt"), "Studio");
    await press("#next");
    assert.equal(await read("#dt"), "Porto");
    await press("#close");
    await press("[data-copy]");
    assert.equal(await page.evaluate(reject => reject ? document.activeElement.value : window.copied, rejectClipboard),
      "https://reslope.dev/llms.txt");
    if (rejectClipboard) await page.keyboard.press("Escape");
    const reportLink = await read(".report code");
    assert.equal(reportLink, "/s/bikes");
    for (const [version, value] of [["2", "1,340"], ["3", "1,340"], ["1", "3,360"]]) {
      await press('[data-version="' + version + '"]');
      assert.equal(await read(".report code"), reportLink);
      assert.equal(await read("#version"), "Version " + version);
      assert.equal(await read("#total"), value);
      if (version === "3") {
        await press('[data-days="weekdays"]');
        assert.equal(await read("#total"), "2,020");
      }
    }
    const bars = await page.$$eval("figure i", els => els.map(el => el.getBoundingClientRect().height));
    assert(Math.abs(bars[5] / bars[6] - 730 / 610) < .01);
    await press("#copy");
    const actual = await page.evaluate(reject => reject ? getSelection().toString() : window.copied, rejectClipboard);
    const commands = await read("#commands");
    assert.equal(actual, commands);
    assert(commands.split("\n").slice(0, -1).every(line => line.endsWith("&&")));
    await page.goto(await page.$eval("a[download]", a => a.href));
    assert.equal(await page.$$eval("meter", meters => meters.slice(-2).reduce((sum, m) => sum + m.value, 0)), 1340);
    await inspect();
    await page.close();
  }
} finally {
  await browser.close();
}
