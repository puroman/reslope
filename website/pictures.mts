/* The pictures of the app on the site, taken from the running app in website/app. Nothing on the site draws the app by hand.
   When a screen or a control that a picture needs is gone, or has another size, this stops and names it. */
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "puppeteer-core";
import sharp from "sharp";
import { writePreviews } from "./app/shared/previews.ts";
import { each, launch, openPage, THEMES, wait } from "./checks/browser.mts";
import { MODES } from "./src/content.ts";
import { PICTURES, pictureFile, type Picture } from "./src/pictures.ts";

interface Take {
  name: Picture; page: string; to?: string;
  /** The size of the window, if the picture shows only a part of it. */ size?: readonly [number, number];
  /** What to press first. Returns the part to photograph. */ act?: (page: Page) => Promise<string | void>;
}

const press = async (page: Page, selector: string) => { await page.locator(selector).setTimeout(6000).click(); await wait(500); };
const pressAria = async (page: Page, prefix: string) => {
  await page.evaluate(name => {
    const button = [...document.querySelectorAll<HTMLElement>("[aria-label]")].find(one => one.ariaLabel!.startsWith(name) && one.getClientRects().length > 0);
    if (!button) throw new Error(`No control "${name}"`);
    button.click();
  }, prefix);
  await wait(700);
};

// Capture gameplay, so that the live frame's "Try it" button is the only start control on the picture.
async function playGame(page: Page) {
  const game = await page.waitForFrame(frame => frame.url().includes("/previews/neon-reaper/"), { timeout: 30_000 });
  await game.waitForSelector("body.ready #m-reap", { timeout: 60_000 });
  await game.$eval("#enter-run", button => (button as HTMLButtonElement).click());
  await game.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

const TAKES: Take[] = [
  ...MODES.flatMap(({ screen, to }): Take[] => {
    const act = screen === "games" ? playGame : undefined;
    return [{ name: `desktop-${screen}`, page: "desktop", to, act }, { name: `web-${screen}`, page: "web", to, act }];
  }),
  { name: "phone-ios", page: "ios" },
  { name: "phone-android", page: "android" },
  { name: "phone-library", page: "ios", to: "/s/croissant-cup", act: async page => { await pressAria(page, "Full screen"); } },
  {
    name: "phone-apps", page: "ios", to: "/s/croissant-cup", act: async page => {
      await pressAria(page, "Full screen");
      const preview = page.frames().find(frame => frame.url().includes("/previews/croissant-cup/"));
      if (!preview) throw new Error("Croissant Cup preview frame not found");
      await preview.evaluate(() => {
        const cup = document.querySelector<HTMLButtonElement>('button[data-page="cup"]');
        if (!cup) throw new Error("Cup tab not found");
        cup.click();
      });
      await wait(600);
    },
  },
  { name: "phone-games", page: "ios", to: "/s/neon-reaper", act: async page => { await pressAria(page, "Full screen"); await playGame(page); } },
  { name: "phone-dashboards", page: "ios", to: "/s/dark-canvas-telemetry", act: async page => { await pressAria(page, "Full screen"); } },
  { name: "phone-templates", page: "ios", to: "/s/launch-checklist-live" },
  { name: "phone-docs", page: "ios", to: "/s/cli-reference-guide", act: async page => { await pressAria(page, "Full screen"); } },
  { name: "reader", page: "web", to: "/s/q4-design-review" },
  { name: "templates", page: "web", to: "/#templates" },
  { name: "search", page: "web", to: "/?q=re" },
  { name: "allow", page: "web", to: "/oauth/authorize" },
  { name: "live", page: "web", to: "/s/launch-checklist-live?panel=live", size: [1240, 780], act: async () => ".reader-data-panel" },
  { name: "share", page: "web", to: "/s/croissant-cup", size: [1240, 780], act: async page => { await press(page, ".reader-share"); return "[role=dialog]"; } },
  {
    name: "comments", page: "web", to: "/notifications/ntf_1", size: [1240, 780], act: async page => {
      const lost = () => page.evaluate(() => document.body.innerText.includes("Could not find the place"));
      // Opened before its page is drawn, the discussion cannot find its place and says so.
      for (let again = 0; again < 4 && await lost(); again++) { await page.reload(); await wait(2500); }
      if (await lost()) throw new Error("The comment has no place");
      await page.$$eval("textarea, [contenteditable=true]", fields => {
        // The card around the discussion: the first one with a shadow.
        let card = fields.at(-1) as HTMLElement | null | undefined;
        while (card && (getComputedStyle(card).boxShadow === "none" || card.offsetHeight < 200)) card = card.parentElement;
        card?.setAttribute("data-cut", "");
      });
      return "[data-cut]";
    },
  },
];

/** People react with emoji in the app. A computer without a font for them would put empty boxes on the site. */
async function needEmoji(browser: Awaited<ReturnType<typeof launch>>) {
  const page = await browser.newPage();
  const colored = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = "40px sans-serif";
    context.fillText("🎉", 0, 45);
    const { data } = context.getImageData(0, 0, 60, 60);
    return data.some((_, at) => at % 4 === 0 && (data[at] !== data[at + 1] || data[at] !== data[at + 2]));
  });
  await page.close();
  if (!colored) throw new Error("The pictures need a font with emoji in color, for example the package fonts-noto-color-emoji");
}

export async function takePictures(app: string, out: string) {
  // The sample artifacts use the fonts of the computer. For the pictures they bring their own.
  const copy = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "reslope-pictures-"));
  const browser = await launch(), wrong: string[] = [];
  try {
    await needEmoji(browser);
    cpSync(app, copy, { recursive: true });
    writePreviews(join(copy, "previews"), "data:font/woff2;base64," + readFileSync(join(import.meta.dirname, "public/inter.woff2")).toString("base64"));
    const shots = THEMES.flatMap(theme => TAKES.map(take => ({ theme, ...take })));
    const capture = async ({ theme, name, page: file, to, size, act }: typeof shots[number]) => {
      const { size: wanted, most = 0 }: { size: readonly [number, number]; most?: number } = PICTURES[name], [width, height] = size ?? wanted;
      const address = new URL(file + ".html", pathToFileURL(copy + "/"));
      address.search = String(new URLSearchParams({ theme, ...(to && { path: to }) }));
      const errors: Error[] = [], page = await openPage(browser, address.href, { width, height, theme, scale: 2, errors });
      page.setDefaultTimeout(6000);
      try {
        if (file === "desktop") await page.evaluate(() => postMessage({ type: "site:desktop-glass", on: true }, "*"));
        await wait(2500);
        const part = await act?.(page);
        if (errors[0]) throw errors[0];
        const box = part ? await page.waitForSelector(part, { visible: true }) : page;
        const png = await box!.screenshot({ type: "png", omitBackground: true });
        const picture = sharp(png), { width: w = 0, height: h = 0 } = await picture.metadata();
        if (Math.abs(w / 2 - wanted[0]) > 1 || Math.abs(h / 2 - wanted[1]) > 1) throw new Error(`It is ${w / 2} by ${h / 2}, and src/pictures.ts says ${wanted.join(" by ")}`);
        await picture.resize({ width: 2 * (most || wanted[0]), withoutEnlargement: true }).webp({ quality: 80, alphaQuality: 100, effort: 6 }).toFile(join(out, "..", pictureFile(name, theme)));
      } catch (error) {
        wrong.push(`${name} ${theme}: ${(error as Error).message.split("\n")[0]}`);
      } finally { await page.close(); }
    };
    // Only run one software-rendered game at a time. Other tabs share its GPU process.
    await each(shots.filter(shot => !shot.name.endsWith("-games")), capture);
    await each(shots.filter(shot => shot.name.endsWith("-games")), capture, 1);
  } finally {
    await browser.close();
    rmSync(copy, { recursive: true, force: true });
  }
  if (wrong.length) throw new Error("No picture of the app for the site:\n" + wrong.join("\n"));
  console.log(`${TAKES.length * THEMES.length} pictures of the app`);
}
