/* Every text against the pixels that are really behind it, painted slopes included. A text needs 4.5:1, or 3:1 from 24px bold
   and 32px up, against 95% of what is behind it. `bun website/checks/contrast.mts` */
import { CASES, each, HOME, launch, openPage, report, wait } from "./browser.mts";
import { MODES } from "../src/content.ts";

const HEIGHT = 900;
const browser = await launch(), wrong: string[] = [];
let seen = 0;
// Every word has its own label and its own slope behind the app. One narrow and one wide width show them all.
const cases = CASES.flatMap(each => MODES.map((_, mode) => ({ ...each, mode })).filter(({ width, mode }) => !mode || width === 390 || width === 1440));

await each(cases, async ({ width, theme, name, mode }) => {
  const page = await openPage(browser, HOME, { width, height: HEIGHT, theme });
  if (mode) { await page.evaluate(mode => document.querySelectorAll<HTMLElement>(".hero-choices button")[mode].click(), mode); await wait(900); }
  const total = mode ? HEIGHT : await page.evaluate(() => document.documentElement.scrollHeight);
  for (let top = 0; top < total; top += HEIGHT) {
    await page.evaluate(top => scrollTo({ top, behavior: "instant" }), top);
    await wait(300);
    const texts = await page.evaluate(() => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgb = (color: string) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
      const found: { text: string; box: number[]; ink: number[]; large: boolean }[] = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const node = walk.currentNode, element = node.parentElement!;
        if (!node.textContent!.trim() || element.closest("style, script") || element.closest(".bar") && scrollY) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          if (box.width < 4 || box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) continue;
          const covered = [[.05, .2], [.5, .2], [.95, .2], [.05, .8], [.5, .8], [.95, .8]].some(([x, y]) => {
            const hit = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
            return !hit || !(element.contains(hit) || hit.contains(element));
          });
          if (covered) continue;
          const style = getComputedStyle(element), size = parseFloat(style.fontSize);
          found.push({ text: node.textContent!.trim().slice(0, 40), box: [box.left + box.width * .06, box.top + box.height * .25, box.width * .88, box.height * .5], ink: rgb(style.color), large: size >= 32 || size >= 24 && Number(style.fontWeight) >= 600 });
        }
      }
      document.head.insertAdjacentHTML("beforeend", "<style id=hide>.mkt *{color:transparent!important;text-decoration-color:transparent!important;transition:none!important}</style>");
      return found;
    });
    const picture = await page.screenshot({ type: "png", encoding: "base64", captureBeyondViewport: false });
    const ratios = await page.evaluate(async (picture, texts) => {
      document.getElementById("hide")!.remove();
      const image = new Image();
      image.src = "data:image/png;base64," + picture;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width; canvas.height = image.height;
      const draw = canvas.getContext("2d", { willReadFrequently: true })!;
      draw.drawImage(image, 0, 0);
      const light = (color: number[]) => color.map(value => (value /= 255) <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, at) => sum + value * [.2126, .7152, .0722][at], 0);
      return texts.map(({ box: [x, y, w, h], ink }) => {
        const { data } = draw.getImageData(x, y, Math.max(1, w), Math.max(1, h)), found: number[] = [], own = light(ink.slice(0, 3));
        for (let at = 0; at < data.length; at += 4 * 7) { const back = light([data[at], data[at + 1], data[at + 2]]); found.push((Math.max(own, back) + .05) / (Math.min(own, back) + .05)); }
        return found.sort((a, b) => a - b)[Math.floor(found.length * .05)];
      });
    }, picture, texts);
    ratios.forEach((ratio, at) => { seen++; if (ratio < (texts[at].large ? 3 : 4.5)) wrong.push(`${name} "${MODES[mode].word}" at ${top}: ${ratio.toFixed(2)} for "${texts[at].text}"`); });
  }
  await page.close();
});
await browser.close();
if (!seen) wrong.push("No text found");
report(`${seen} lines of text`, wrong);
