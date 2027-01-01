import type { Page } from "puppeteer-core";

export const stillStyle = "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }";

// Sample dates count back from noon UTC. Reset the sequence for each document.
function freezeSampleData() {
  const Real = Date, noon = Real.UTC(2027, 0, 1, 12);
  window.Date = new Proxy(Real, {
    apply: () => new Real(noon).toString(),
    construct: (target, args) => Reflect.construct(target, args.length ? args : [noon]),
    get: (target, key) => key === "now" ? () => noon : Reflect.get(target, key),
  });
  let seed = 1;
  Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

export async function setGalleryMedia(page: Page, theme: string, size: { width: number; height: number }) {
  await page.setViewport({ ...size, deviceScaleFactor: 1 });
  await page.emulateLocale("en-US");
  // setContent keeps the current document. goto creates another.
  await page.evaluateOnNewDocument(freezeSampleData);
  await page.evaluate(freezeSampleData);
  await page.emulateTimezone("UTC");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
}
