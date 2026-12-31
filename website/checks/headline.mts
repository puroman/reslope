/* The headline has two lines at every width, with every word, inside the page. `bun website/checks/headline.mts` */
import { HOME, launch, openPage, report, wait } from "./browser.mts";
import { MODES } from "../src/content.ts";

const browser = await launch(), wrong: string[] = [];
const page = await openPage(browser, HOME, { width: 390, height: 860, theme: "light" });
let seen = 0;
for (const width of [320, 360, 390, 430, 640, 768, 1024, 1360, 1440, 1920]) {
  await page.setViewport({ width, height: 860 });
  for (const { word } of MODES) {
    await wait(60);
    const got = await page.evaluate(() => {
      const title = document.querySelector("h1.mkt-lines")!, size = parseFloat(getComputedStyle(title).fontSize);
      const lines = [...title.children].map(line => { const range = document.createRange(); range.selectNodeContents(line); return range.getBoundingClientRect(); });
      return { text: title.textContent, lines: lines.length, wrapped: lines.some(line => line.height > size * 1.7), out: lines.some(line => line.left < 8 || line.right > innerWidth - 8) };
    });
    seen++;
    if (got.text !== `Finally, a sweet home for all your ${word}`) wrong.push(`${width}: it says "${got.text}" and not "${word}"`);
    if (got.lines !== 2 || got.wrapped || got.out) wrong.push(`${width} ${word}: ${got.lines !== 2 ? got.lines + " lines" : got.wrapped ? "a line breaks" : "it leaves the page"}`);
    await page.$eval("h1.mkt-lines button", button => (button as HTMLElement).click());
  }
}
await browser.close();
report(`${seen} headlines`, wrong);
