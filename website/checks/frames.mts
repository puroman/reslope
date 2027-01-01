/* Presses every link in the apps of the frames. Each one has to stay in its app and to find a page there.
   On the phone, a press has to lead into full screen and out of it again.
   With the sidebar of the desktop app closed, the title has to stand beside the buttons of the window and not under them.
   On the phones an artifact has to follow the theme.
   `bun website/checks/frames.mts`, and `FRAMES="web desktop"` takes some of the apps. */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "puppeteer-core";
import { each, launch, openPage, report, SITE, type Theme, wait } from "./browser.mts";

type App = "web" | "desktop" | "ios" | "android";
const SCREENS = ["/", "/?scope=collections", "/?folder=fld_design", "/?folder=fld_games", "/#templates", "/s/q4-design-review", "/inbox", "/account", "/for-agents", "/for-agents/reference", "/no-such-page"];
const all: App[] = ["web", "desktop", "ios", "android"], asked = process.env.FRAMES?.split(" ");
const apps = asked ? all.filter(app => asked.includes(app)) : all;
/** The phone apps have buttons and no links, and no address for a screen. A link that comes to them is pressed as well. */
const CASES = apps.flatMap(app => (app === "web" || app === "desktop" ? SCREENS : ["/"]).map(screen => ({ app, screen })));
/** The sample server's own address in the links. */
const OWN = "https://studio.reslope.test";

export async function pressLinks(browser: Awaited<ReturnType<typeof launch>>) {
  const wrong: string[] = [], pressed = new Map<App, Set<string>>(apps.map(app => [app, new Set()]));
  /** The frame with the app's pages. It is gone once another page is in its place. */
  const pages = (page: Page, app: App) => page.frames().find(frame => frame.url().split("?")[0].endsWith(`/app/${app === "desktop" ? "desktop-page" : app}.html`));
  const open = async (app: App, screen: string, theme: Theme = "light") => {
    const page = await openPage(browser, `${pathToFileURL(join(SITE, `app/${app}.html`)).href}?${new URLSearchParams({ theme, path: screen })}`, { width: 1080, height: 690, theme });
    for (let tries = 0; tries < 60; tries++) {
      if (await pages(page, app)?.evaluate(() => document.body.innerText.trim().length > 40).catch(() => false)) break;
      await wait(150);
    }
    await wait(700);
    return page;
  };
  /** The links that lead somewhere in the app, in the order of the page. */
  const links = async (page: Page, app: App) => await pages(page, app)?.evaluate(own => [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link, at) => {
    const href = link.getAttribute("href")!;
    return { at, href, look: link.className, name: (link.getAttribute("aria-label") || link.textContent || "").trim().slice(0, 50), inside: link.getClientRects().length > 0 && (/^\/(?!\/)/.test(href) || href.startsWith(own)) };
  }).filter(link => link.inside), OWN) ?? [];

  await each(CASES, async ({ app, screen }) => {
    const first = await open(app, screen), there = await links(first, app), done = pressed.get(app)!;
    if (!pages(first, app)) wrong.push(`${app}: ${screen} does not open`);
    await first.close();
    for (const { href, look, name } of there) {
      // The same link of the same kind is on many screens.
      const key = `${href} ${look}`;
      if (done.has(key)) continue;
      done.add(key);
      const page = await open(app, screen), say = (text: string) => wrong.push(`${app}: "${name}" on ${screen}, to ${href}, ${text}`);
      page.on("popup", popup => { say("opens another window"); void popup?.close(); });
      const link = (await links(page, app)).find(other => other.href === href && other.look === look);
      if (!link) say("is gone when the screen opens again");
      else {
        await pages(page, app)!.evaluate(at => document.querySelectorAll<HTMLAnchorElement>("a[href]")[at].click(), link.at).catch(() => {});
        await wait(900);
        const text = await pages(page, app)?.evaluate(() => document.body.innerText).catch(() => undefined);
        if (text === undefined) say("leaves the app");
        else if (/Page not found/i.test(text)) say("finds no page");
        else if (!text.trim()) say("shows nothing");
      }
      await page.close();
    }
  });
  for (const [app, { size }] of pressed) if ((app === "web" || app === "desktop") && size < 10) wrong.push(`${app}: only ${size} links to press`);

  if (apps.includes("desktop")) {
    const page = await open("desktop", "/");
    await page.$eval("#sidebar", button => (button as HTMLButtonElement).click());
    await wait(700);
    const ends = await page.$$eval("#mac-lights, #sidebar", parts => Math.max(...parts.map(part => part.getBoundingClientRect().right)));
    const title = await pages(page, "desktop")?.evaluate(() => document.querySelector(".app-heading")?.getBoundingClientRect().left);
    if (title === undefined) wrong.push("desktop: no title with the sidebar closed");
    else if (title < ends) wrong.push(`desktop: with the sidebar closed, the title begins at ${Math.round(title)} and the buttons of the window end at ${Math.round(ends)}`);
    await page.close();
  }
  // On the phone, full screen has one floating button. Real presses, because a layer above it can take them.
  for (const app of apps.filter(app => app === "ios" || app === "android")) {
    const page = await open(app, "/", "dark");
    for (const name of ["Weekly Metrics", "Full screen", "Show controls", "Exit full screen", "Full screen"]) {
      const at = await pages(page, app)?.evaluate(name => {
        const button = [...document.querySelectorAll<HTMLElement>("[aria-label]")].find(one => one.ariaLabel!.startsWith(name) && one.getClientRects().length > 0);
        button?.scrollIntoView({ block: "center" });
        const box = button?.getBoundingClientRect();
        return box && { x: box.x + box.width / 2, y: box.y + box.height / 2, meets: !!button!.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) };
      }, name);
      if (!at?.meets) { wrong.push(`${app}: a press ${at ? "does not reach" : "finds no"} "${name}"`); break; }
      await page.mouse.click(at.x, at.y);
      await wait(900);
      if (name !== "Weekly Metrics") continue;
      for (const theme of ["dark", "light"] as const) {
        await pages(page, app)?.evaluate(theme => window.postMessage({ type: "site:theme", theme }, "*"), theme);
        await wait(500);
        const has = await page.frames().find(frame => frame.url().includes("/previews/"))?.evaluate(() => document.documentElement.dataset.theme ?? "none").catch(() => undefined);
        if (has !== theme) wrong.push(`${app}: the theme of an artifact is "${has}" and not "${theme}"`);
      }
    }
    await page.close();
  }
  return { wrong, count: [...pressed.values()].reduce((sum, { size }) => sum + size, 0) };
}

if (import.meta.main) {
  const browser = await launch(), { wrong, count } = await pressLinks(browser);
  await browser.close();
  report(`${count} links in the frames`, wrong);
}
