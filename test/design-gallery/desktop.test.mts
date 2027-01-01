import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "puppeteer-core";
import { openGallery } from "./browser.mts";

const text = ["fontSize", "lineHeight", "fontWeight", "color"], box = ["backgroundColor", "borderTopLeftRadius"], line = ["borderTopWidth", "borderTopColor"], height = ["height"];
/** What has to be the same. Left out is what differs on purpose, with the reason. */
const parts: Record<string, string[]> = {
  primary: [...text, ...box, ...height], secondary: [...text, ...box, ...line, ...height], ghost: [...text, ...box, ...height], danger: [...text, ...box, ...height],
  small: [...text, ...box, ...line, ...height], icon: [...box, ...height, "width", "color"], disabled: [...height, "opacity"],
  switch: [...box, ...height, "width"], "switch on": [...box, ...height, "width"],
  // The chosen segment lies on a shape of its own in the catalogue, so only its text can be compared.
  segmented: box, segment: [...text, ...height], "segment on": [...text, ...height],
  label: text, input: [...text, ...box, ...line, ...height],
  banner: [...text, ...box, ...line], "banner title": text, "banner good": box, "banner bad": box,
  rows: [...box, ...line, "boxShadow"], "row title": text, "row note": text,
  // In the window the menu lies over the view of a page, which it cannot blur, so there it is not see-through.
  menu: ["borderTopLeftRadius", ...line, "boxShadow"], "menu item": [...text, "borderTopLeftRadius", "height"],
  dialog: [...box, ...line], "dialog title": text,
  toast: [...box, ...line, "backdropFilter", "boxShadow", "fontSize", "fontWeight", "color"],
};
const catalogue: Record<string, string> = { menu: ".ds-popover", "menu item": ".ds-popover [role=menuitem]", dialog: ".ds-dialog", "dialog title": ".ds-dialog-title", toast: ".ds-toast" };
const textOf: Record<string, string> = { toast: ".ds-toast-title" };

/** The same color can be written in many ways, so each is drawn. */
const look = (page: Page, asks: { name: string; find: string; text?: string; properties: string[] }[]) => page.evaluate(asks => {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const drawn = (value: string) => value.replace(/(?:rgba?|oklch|oklab|lab|color)\([^()]*\)/g, color => {
    canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return a ? `#${[r, g, b].map(part => Math.round(part! / 4) * 4).join()}/${Math.round(a! / 5) * 5}` : "none";
  });
  return asks.map(({ name, find, text, properties }) => {
    const element = document.querySelector(find);
    if (!element) return { [name + " is there"]: "no" };
    const words = (text && element.querySelector(text)) || element;
    return Object.fromEntries(properties.map(property => {
      const style = getComputedStyle(/^(?:font|line|color)/.test(property) ? words : element) as unknown as Record<string, string>;
      // A corner is never rounder than half the height.
      if (property === "borderTopLeftRadius") return [`${name}: ${property}`, Math.min(Number.parseFloat(style[property]!), element.getBoundingClientRect().height / 2)];
      // A shadow that is not there is written out by Tailwind.
      const value = drawn(property === "height" || property === "width" ? `${(element as HTMLElement).offsetHeight && element.getBoundingClientRect()[property]}px` : style[property]!);
      return [`${name}: ${property}`, property === "boxShadow" ? value.split(/,\s*(?=#|none)/).filter(part => !/^none/.test(part)).join(", ") : value];
    }));
  }).reduce((all, one) => Object.assign(all, one), {} as Record<string, string | number>);
}, asks);

for (const mode of ["light", "dark"]) test(`the desktop window builds its controls as the catalogue does in ${mode}`, async t => {
  const { browser, url } = await openGallery(t), pages: Record<string, string | number>[] = [];
  for (const [file, find] of [["desktop.html", (name: string) => catalogue[name] ?? `[data-part="${name}"]`], ["desktop-window.html", (name: string) => `[data-part="${name}"]`]] as const) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(url + file);
    await page.waitForSelector(find("toast"));
    await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; }" });
    await page.evaluate(async () => { await document.fonts.ready; });
    pages.push(await look(page, Object.entries(parts).map(([name, properties]) => ({ name, properties, find: find(name), text: textOf[name] }))));
    await page.close();
  }
  const [real, own] = pages as [typeof pages[0], typeof pages[0]];
  assert.deepEqual(Object.keys({ ...real, ...own }).filter(key => real[key] !== own[key]).map(key => `${key} is ${own[key]}, and ${real[key]} in the catalogue`), []);
});
