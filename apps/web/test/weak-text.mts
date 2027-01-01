import assert from "node:assert/strict";
import type { Page } from "puppeteer-core";

type Line = { text: string; box: number[]; ink: number[]; large: boolean };

/** Every line of text in a place, against the pixels that are really behind it. Answers those below WCAG AA. */
export async function weak(page: Page, place: string) {
  const lines = await page.evaluate(place => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, found: Line[] = [];
    for (const root of document.querySelectorAll(place)) for (const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); walk.nextNode();) {
      const node = walk.currentNode, element = node.parentElement!, style = getComputedStyle(element);
      if (!node.textContent!.trim() || style.visibility !== "visible" || element.closest(":disabled, [aria-disabled=true], .sr-only, .ds-avatar")) continue;
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = style.color;
      canvas.fillRect(0, 0, 1, 1);
      const ink = [...canvas.getImageData(0, 0, 1, 1).data], size = Number.parseFloat(style.fontSize), range = document.createRange();
      range.selectNodeContents(node);
      for (const { left, top, width, height, right, bottom } of range.getClientRects()) {
        if (width < 4 || height < 4 || left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) continue;
        if (![.1, .5, .9].every(x => { const hit = document.elementFromPoint(left + width * x, top + height / 2); return hit && (element.contains(hit) || hit.contains(element)); })) continue;
        found.push({ text: node.textContent!.trim().slice(0, 40), box: [left, top, width, height], ink, large: size >= 24 || size >= 18.66 && Number(style.fontWeight) >= 700 });
      }
    }
    return found;
  }, place);
  assert.ok(lines.length > 0, `${place} has text`);
  const hide = await page.addStyleTag({ content: "* { color: transparent !important; caret-color: transparent !important } svg { visibility: hidden !important }" });
  const picture = await page.screenshot({ type: "png", encoding: "base64" });
  await hide.evaluate(node => (node as Element).remove());
  return await page.evaluate(async (picture, lines) => {
    const image = new Image();
    image.src = "data:image/png;base64," + picture;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), draw = canvas.getContext("2d", { willReadFrequently: true })!;
    draw.drawImage(image, 0, 0);
    const light = (color: number[]) => [.2126, .7152, .0722].reduce((sum, part, at) => { const v = color[at]! / 255; return sum + part * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); }, 0);
    return lines.flatMap(({ text, box: [x, y, width, height], ink, large }) => {
      const { data } = draw.getImageData(x!, y!, width!, height!), ratios: number[] = [], own = light(ink);
      for (let at = 0; at < data.length; at += 4) {
        const back = light([...data.slice(at, at + 3)]);
        ratios.push((Math.max(own, back) + .05) / (Math.min(own, back) + .05));
      }
      // The few pixels of a rounded corner or a line beside the words do not count.
      const ratio = ratios.sort((a, b) => a - b)[Math.floor(ratios.length * .03)]!;
      return ratio < (large ? 3 : 4.5) ? [`${ratio.toFixed(2)} "${text}"`] : [];
    });
  }, picture, lines);
}
