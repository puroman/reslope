/* The app keeps round corners, as a picture and running. What blurs its background inside a frame can escape the clip of the
   frame and paint a square corner. So the outermost pixels of every corner are photographed with and without the app:
   they must not change. `bun website/checks/corners.mts` */
import sharp from "sharp";
import type { Page } from "puppeteer-core";
import { CASES, each, HOME, launch, openPage, report, startApps, wait } from "./browser.mts";

const HEIGHT = 860, CORNERS = [["top left", 0, 0], ["top right", 1, 0], ["bottom left", 0, 1], ["bottom right", 1, 1]] as const;
const browser = await launch(), wrong: string[] = [];
let seen = 0;

async function measure(page: Page, name: string, width: number) {
  const apps = await page.$$(".mkt-app");
  for (const app of apps) {
    if (!await app.evaluate(box => box.getClientRects().length > 0)) continue;
    const title = await app.evaluate(box => box.querySelector("iframe")?.title ?? box.querySelector("img")!.alt);
    for (const [corner, right, bottom] of CORNERS) {
      // Puppeteer counts a clip from the top of the page, and the scroll can end on half a point.
      const at = await app.evaluate((box, bottom) => {
        const edge = box.getBoundingClientRect();
        scrollBy({ top: (bottom ? edge.bottom : edge.top) - innerHeight / 2, behavior: "instant" });
        const { left, top, right, bottom: end } = box.getBoundingClientRect();
        return { left, top, right, end, scrolled: Math.round(scrollY) };
      }, bottom);
      await wait(120);
      // A whole point inside the box, and outside of the round corner.
      const x = right ? Math.floor(at.right) - 1 : Math.ceil(at.left), y = bottom ? Math.floor(at.end) - 1 : Math.ceil(at.top);
      if (x < 0 || y < 0 || x + 1 > width || y + 1 > HEIGHT) { wrong.push(`${name}: the ${corner} corner of ${title} is out of view`); continue; }
      const photo = async () => sharp(await page.screenshot({ clip: { x, y: y + at.scrolled, width: 1, height: 1 }, captureBeyondViewport: false })).removeAlpha().raw().toBuffer();
      const show = (visibility: string) => app.evaluate((box, visibility) => { for (const part of box.querySelectorAll<HTMLElement>("iframe, picture")) part.style.visibility = visibility; }, visibility);
      const shown = await photo();
      await show("hidden");
      const without = await photo();
      await show("");
      const most = Math.max(...shown.map((value, index) => Math.abs(value - without[index])));
      seen++;
      // A shade or two is the rounding of colors.
      if (most > 6) wrong.push(`${name}: the ${corner} corner of ${title} is square (${most} of 255 off)`);
    }
  }
}

await each(CASES, async ({ width, theme, name }) => {
  const page = await openPage(browser, HOME, { width, height: HEIGHT, theme, scale: 2 });
  for (const image of await page.$$(".mkt-app img")) await image.evaluate(async img => { (img as HTMLImageElement).loading = "eager"; await (img as HTMLImageElement).decode().catch(() => {}); });
  await measure(page, name + " picture", width);
  if (!await startApps(page)) wrong.push(`${name}: no app to start`);
  await measure(page, name + " running", width);
  await page.close();
});
await browser.close();
report(`${seen} corners`, wrong);
