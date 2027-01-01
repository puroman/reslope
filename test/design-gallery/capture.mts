import type { Page } from "puppeteer-core";

export const stillStyle = "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }";

export async function setGalleryMedia(page: Page, theme: string) {
  await page.emulateTimezone("UTC");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
}
