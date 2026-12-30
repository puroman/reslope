import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import tailwindcss from "@tailwindcss/vite";
import puppeteer from "puppeteer-core";
import { build } from "vite";
import { expect, it, vi } from "vitest";
import { IllustratedCovers } from "./fixtures/illustrated-covers";

vi.mock("../packages/ui/feed/cover-preference", () => ({ useIllustratedCovers: () => true }));

it.skipIf(!process.env.E2E_CHROME)("keeps the silhouette clear in the real library frame and simplifies compact artwork", async () => {
  const result = await build({
    configFile: false, logLevel: "silent", plugins: [tailwindcss()],
    build: { write: false, rollupOptions: { input: resolve("apps/web/src/tailwind.css") } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Missing library styles");
  const css = bundle.output.flatMap(asset => asset.type === "asset" && asset.fileName.endsWith(".css") ? [asset.source] : [])
    .concat(["packages/ui/design/tokens.css", "apps/web/src/base.css"].map(file => readFileSync(file, "utf8"))).join("\n");
  const browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, args: process.env.CI ? ["--no-sandbox"] : [] });
  try {
    const page = await browser.newPage();
    for (const layout of ["grid", "list"] as const) {
      const markup = renderToStaticMarkup(createElement(IllustratedCovers, { layout }));
      await page.setViewport({ width: layout === "grid" ? 800 : 390, height: 700 });
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}
        main { display: grid; grid-template-columns: repeat(${layout === "grid" ? 2 : 1}, minmax(0,1fr)); padding: 16px; gap: 12px }
        </style><main>${markup}</main>`);
      const sample = await page.$eval(".ds-card-cover:has([data-cover=report])", node => ({
        background: getComputedStyle(node).backgroundColor,
        border: getComputedStyle(node, "::after").borderTopWidth,
        text: node.querySelector("text")!.getBoundingClientRect().width,
        motif: node.querySelector("rect[class]")!.getBoundingClientRect().width,
        width: node.getBoundingClientRect().width,
      }));
      expect(sample.background).toBe("rgba(0, 0, 0, 0)");
      expect(sample.border).toBe("0px");
      expect(sample.width).toBeGreaterThan(60);
      expect(sample.text > 0).toBe(layout === "grid");
      expect(sample.motif > 0).toBe(layout === "list");
      const shots = process.env.COVER_SHOTS;
      if (shots) await page.screenshot({ path: join(shots, `covers-${layout}.png`) as `${string}.png`, fullPage: true });
    }
  } finally { await browser.close(); }
}, 90_000);
