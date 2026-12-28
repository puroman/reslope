import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { launch, type Browser, type Frame, type Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { FRAME_MESSAGES } from "@reslope/contracts/preview-canvas";
import { authoredSource, framePage } from "@/lib/viewing/page";

const HEIGHT = 700, CLOCK = 59, MOUNT = "/team", OLD = `${MOUNT}/api/preview/trip~v3.old/`, NEW = `${MOUNT}/api/preview/trip~v3.new-1_a/`;
type Outer = Window & { clock: number; stays: unknown[]; heard: string[]; color: string; apply: () => void };

/** The app's own page, as docs/API.md describes it: it keeps the clock free in one of two ways, whichever the artifact's page needs. */
const outer = (src: string, answers: boolean) => `<!doctype html><style>html,body{margin:0;height:100%}body{box-sizing:border-box}iframe{border:0;display:block;width:100%;height:100%}</style>
<iframe sandbox="allow-scripts allow-forms allow-modals" src="${src}"></iframe><script>
  const frame = document.querySelector("iframe"); let below = false; window.clock = ${CLOCK}; window.stays = []; window.heard = [];
  window.apply = () => {
    const above = below ? clock : 0;
    document.body.style.paddingTop = above + "px";
    frame.contentWindow.postMessage({ type: "${FRAME_MESSAGES.space}", inside: clock - above, above }, "*");
  };
  addEventListener("message", ({ source, data }) => {
    if (source !== frame.contentWindow) return;
    heard.push(data.type || Object.keys(data)[0]);
    if ("__artifactCanvas" in data) window.color = data.__artifactCanvas;
    if (${answers} && "__artifactCanvas" in data) apply();
    if (data.type === "${FRAME_MESSAGES.stays}") { stays.push(data.stays); below = data.stays === true; if (${answers}) apply(); }
  });
</script>`;

const text = (lines: number) => `<div id="text">${Array.from({ length: lines }, (_, line) => `<p style="height:40px;margin:0">Line ${line}</p>`).join("")}</div>`;
const pages: Record<string, string> = {
  long: `<body style="margin:0">${text(50)}<h2 id="part">Part</h2>${text(50)}</body>`,
  padded: `<style>html{padding-top:20px;scroll-padding-top:10px}body{margin:0}</style>${text(50)}<h2 id="part">Part</h2>${text(50)}`,
  screen: '<style>body{margin:0}main{height:100vh}</style><main><button>Play</button></main>',
  short: '<body style="margin:0"><p>Hello</p></body>',
  almost: `<body style="margin:0"><div style="height:${HEIGHT - 20}px">Almost as long as the screen</div></body>`,
  placed: '<body style="margin:0"><div style="position:absolute;top:0;height:2000px">A design with fixed places</div></body>',
  dialog: `<body style="margin:0"><button id="open" onclick="box.hidden=false">Open</button>${text(100)}<div id="box" hidden style="position:fixed;inset:0;background:#eef"><button id="close" onclick="event.stopPropagation();box.hidden=true">Close</button></div></body>`,
  sheet: `<style>body{margin:0}#box{position:fixed;inset:0;background:#eef;transform:translateY(100%);visibility:hidden;transition:all .25s}#box.on{transform:none;visibility:visible}</style><button id="open" onclick="box.className='on'">Open</button>${text(100)}<div id="box"><button id="close" onclick="box.className=''">Close</button></div>`,
  between: `<style>body{margin:0}div{height:900px}@media(min-height:${HEIGHT - 30}px){div{height:500px}}</style><div>Short on a high screen</div>`,
  sticky: `<body style="margin:0"><header id="bar" style="position:sticky;top:0;height:50px;background:#eee">Menu</header>${text(100)}</body>`,
  fixed: `<body style="margin:0"><header id="bar" style="position:fixed;top:0;width:100%;height:50px;background:#eee">Menu</header>${text(100)}</body>`,
  behind: `<body style="margin:0"><div style="position:fixed;inset:0;z-index:-1;background:#eef"></div>${text(100)}</body>`,
  table: `<body style="margin:0"><table>${'<tr><th style="position:sticky;left:0;height:40px">Name</th><td>1</td></tr>'.repeat(100)}</table></body>`,
  form: `<body style="margin:0"><input id="name"><a id="jump" href="#part">Part</a><a id="more" href="more.html">More</a>${text(50)}<h2 id="part">Part</h2>${text(50)}</body>`,
  more: "<h1>More</h1>",
  own: '<body style="margin:0;background:#123456"><main style="background:#ff5a36;min-height:100vh">Its own colour</main></body>',
  oklch: '<body style="margin:0;background:oklch(1 0 0)"><p>A colour of Tailwind</p></body>',
  screenful: '<body style="margin:0"><div style="background:oklch(0 0 0);min-height:100vh">A colour of Tailwind on one element</div></body>',
  layer: `<body style="margin:0"><div style="position:fixed;inset:0;z-index:-1;background:#ff5a36"></div><main style="max-width:300px;margin:auto;background:#fff">${text(50)}</main></body>`,
  gradient: '<body style="margin:0;background:linear-gradient(135deg, #ff5a36, #123456)"><p>A gradient</p></body>',
  clear: '<body style="margin:0;background:linear-gradient(135deg, transparent, rgba(1, 2, 3, .5), oklch(1 0 0 / .2), #ff5a36, #123456)"><p>It starts with nothing</p></body>',
  dots: '<body style="margin:0"><div style="position:absolute;inset:0;background:radial-gradient(#e5e7eb 1px,transparent 1px) 0 0/16px 16px #fff"></div></body>',
  lines: '<body style="margin:0"><div style="min-height:100vh;background:linear-gradient(to right,transparent calc(100% - 1px),#ccc 0) 0 0/20px 20px #fff"></div></body>',
  round: '<body style="margin:0;background:radial-gradient(circle at calc(50% + 10px) 20%,#ffd23f,#ff5a36)"></body>',
  over: '<body style="margin:0"><div style="min-height:100vh;background:linear-gradient(#7b2ff7,#0b3fd9) #000"></div></body>',
  both: '<body style="margin:0"><div style="min-height:100vh;background:radial-gradient(#e5e7eb 1px,transparent 1px) 0 0/16px 16px,linear-gradient(#7b2ff7,#0b3fd9)"></div></body>',
  address: `<body style="margin:0;background:url('data:image/svg+xml,linear-gradient(rgb(1, 2, 3))')"><p>The address of a picture</p></body>`,
  shade: '<body style="margin:0"><div style="background:#ff5a36;min-height:100vh">Page</div><div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"><dialog open>Question</dialog></div></body>',
  header: `<body style="margin:0"><header style="height:200px;background:#ff5a36">A header alone</header>${text(50)}</body>`,
  marked: '<style>[data-theme=light]{background:#fff}[data-theme=dark]{background:#0a141e}</style><body>Knows only the mark</body>',
  // Whole pages without a head tag.
  light: '<!doctype html><html lang="en" data-theme="light"><meta charset="utf-8"><style>[data-theme=dark]{background:#0a141e}</style><p>Chose light</p>',
  noted: '<!-- A note --><!DOCTYPE html>\n<!-- Another --><html data-theme="light"><title>Chose light</title><p>Text</p>',
  headless: '<!doctype html><html lang="en"><meta charset="utf-8"><style>[data-theme=dark]{background:#0a141e}</style><p>Chose nothing</p>',
  rootless: '<!doctype html><meta charset="utf-8"><style>[data-theme=dark]{background:#0a141e}</style><p>Chose nothing</p>',
};

describe.skipIf(!process.env.E2E_CHROME)("An artifact in the frame of an app", () => {
  let server: Server, browser: Browser, origin: string, asked: string[] = [];
  const open: Page[] = [];
  beforeAll(async () => {
    server = createServer(({ url, headers }, answer) => {
      const { pathname, searchParams } = new URL(url!, "http://" + headers.host);
      asked.push(pathname);
      answer.setHeader("content-type", "text/html");
      if (pathname === "/app") return void answer.end(outer(searchParams.get("src")!, searchParams.get("answers") === "1"));
      const at = /^(\/team\/api\/preview\/[^/]+\/)(folder\/)?(\w+)\.html$/.exec(pathname), page = at && pages[at[3]];
      if (!page) return void answer.writeHead(404).end();
      answer.setHeader("content-security-policy", "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts");
      const [, root, folder = "", name] = at;
      answer.end(framePage(page.startsWith("<!") ? page : `<!doctype html><html><head></head>${page}</html>`, { root, base: root + folder, mount: MOUNT, path: `${folder}${name}.html`, forApp: true,
        reader: searchParams.has("anyone") ? "*" : origin }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 30_000);
  afterEach(async () => { await Promise.all(open.splice(0).map(page => page.close())); });
  afterAll(async () => {
    await browser?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  const pause = (ms = 350) => new Promise(resolve => setTimeout(resolve, ms));
  async function show(name: string, { from = origin, answers = true, root = OLD, query = "" } = {}) {
    const page = await browser.newPage();
    open.push(page);
    await page.setViewport({ width: 390, height: HEIGHT });
    asked = [];
    await page.goto(`${from}/app?answers=${answers ? 1 : 0}&src=${encodeURIComponent(origin + root + name + ".html" + query)}`);
    await pause();
    const frame = page.frames().find(item => item !== page.mainFrame())!;
    return { page, frame, stays: () => page.evaluate(() => (window as unknown as Outer).stays), send: (message: unknown) => post(page, message) };
  }
  const post = async (page: Page, message: unknown) => {
    await page.evaluate(data => document.querySelector("iframe")!.contentWindow!.postMessage(data, "*"), message);
    await pause(30);
  };
  const space = (inside: unknown, above: unknown = 0) => ({ type: FRAME_MESSAGES.space, inside, above });
  const renew = (url: unknown) => ({ type: FRAME_MESSAGES.address, url });
  const padding = (frame: Frame) => frame.evaluate(() => getComputedStyle(document.documentElement).paddingTop);
  const top = (frame: Frame, selector: string) => frame.$eval(selector, node => Math.round(node.getBoundingClientRect().top));
  const scroll = async (frame: Frame, ...places: number[]) => {
    for (const place of places) { await frame.evaluate(y => scrollTo(0, y), place); await pause(180); }
  };
  const base = (frame: Frame) => frame.evaluate(() => document.querySelector("base")!.href);

  const ORANGE = "rgb(255, 90, 54)", WHITE = "rgb(255, 255, 255)";
  // With the space for the clock in it, as every page here.
  it.each([
    ["own", "rgb(18, 52, 86)"], ["oklch", WHITE], ["screenful", "rgb(0, 0, 0)"], ["layer", ORANGE], ["gradient", ORANGE], ["clear", ORANGE],
    ["dots", WHITE], ["lines", WHITE], ["round", "rgb(255, 210, 63)"], ["over", "rgb(123, 47, 247)"], ["both", "rgb(123, 47, 247)"],
    ["address", WHITE], ["shade", ORANGE], ["header", WHITE], ["short", WHITE],
  ])("reports what a person sees as the background: %s", async (name, color) => {
    const { page } = await show(name);
    await page.waitForFunction(color => (window as unknown as Outer).color === color, { timeout: 5000 }, color);
  });

  it.each(["alone", "in the app's page"])("follows the system's light and dark while it is open: %s", async where => {
    const { page, frame } = await show("marked"), theme = (value: string) => page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    if (where === "alone") await page.goto(origin + OLD + "marked.html");
    const shown = where === "alone" ? page.mainFrame() : frame;
    for (const [value, color] of [["dark", "rgb(10, 20, 30)"], ["light", WHITE], ["dark", "rgb(10, 20, 30)"]]) {
      await theme(value);
      await shown.waitForFunction(color => getComputedStyle(document.documentElement).backgroundColor === color, { timeout: 5000 }, color);
      if (shown === frame) await page.waitForFunction(color => (window as unknown as Outer).color === color, { timeout: 5000 }, color);
    }
  });

  // Only a browser shows this: jsdom gives the root the page's own attributes afterwards.
  it.each([["light", "light"], ["noted", "light"], ["headless", undefined], ["rootless", undefined]])("draws a page without a head tag as on its own, with the theme it chose: %s", async (name, chosen) => {
    const { page, frame } = await show(name);
    for (const system of ["dark", "light"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: system }]);
      await frame.goto(origin + OLD + name + ".html");
      const [mode, theme, lang, own] = await frame.evaluate(() => [document.compatMode, document.documentElement.dataset.theme, document.documentElement.lang, document.documentElement.outerHTML]);
      expect([mode, theme, lang]).toEqual(["CSS1Compat", chosen ?? system, /lang="(\w+)"/.exec(pages[name])?.[1] ?? ""]);
      expect(/^<html[^>]*>/.exec(authoredSource(own!))![0]).toBe(/<html[^>]*>/.exec(pages[name])?.[0] ?? "<html>");
    }
  });

  it("reports a change of the page's own colour once per frame", async () => {
    const { page, frame } = await show("own");
    await pause(1800);
    const count = () => page.evaluate(() => (window as unknown as Outer).heard.filter(name => name === "__artifactCanvas").length), before = await count();
    await frame.evaluate(async () => { for (const color of ["red", "lime", "blue"]) { document.body.style.background = color; await Promise.resolve(); } });
    await page.waitForFunction(() => (window as unknown as Outer).color === "rgb(0, 0, 255)");
    expect(await count()).toBe(before + 1);
  });

  describe("room for the clock", () => {
    it("moves a long page down, also for a jump, and follows a new height", async () => {
      const { page, frame, stays } = await show("long");
      expect(await stays()).toEqual([false]);
      expect(await top(frame, "#text")).toBe(CLOCK);
      await frame.evaluate(() => { location.hash = "part"; });
      expect(await top(frame, "#part")).toBe(CLOCK);
      await page.evaluate(() => { const app = window as unknown as Outer; app.clock = 0; app.apply(); });
      await scroll(frame, 0);
      expect(await top(frame, "#text")).toBe(0);
      expect(await stays()).toEqual([false]);
    });

    it("adds to the space that a page has of its own", async () => {
      const { frame } = await show("padded");
      expect(await top(frame, "#text")).toBe(CLOCK + 20);
      await frame.evaluate(() => { location.hash = "part"; });
      expect(await top(frame, "#part")).toBe(CLOCK + 10);
    });

    it("ignores everything that is no height", async () => {
      const { frame, send, stays } = await show("long", { answers: false });
      for (const value of ["59", null, -1, 201, 1e9, [59], { px: 59 }, "0}body{display:none"]) {
        for (const message of [space(value), space(CLOCK, value)]) await send(message);
      }
      for (const message of [{ type: FRAME_MESSAGES.space }, { type: FRAME_MESSAGES.space, inside: CLOCK }, null, "59"]) await send(message);
      await pause();
      expect([await padding(frame), await stays()]).toEqual(["0px", []]);
    });

    it("comes back after the page has set its own style sheets", async () => {
      const { frame, page } = await show("long");
      await frame.evaluate(() => { const own = new CSSStyleSheet(); own.replaceSync("body{color:rgb(1,2,3)}"); document.adoptedStyleSheets = [own]; });
      await pause();
      expect([await top(frame, "#text"), await frame.evaluate(() => getComputedStyle(document.body).color)]).toEqual([CLOCK, "rgb(1, 2, 3)"]);
      await frame.evaluate(() => { document.adoptedStyleSheets = document.adoptedStyleSheets.slice(0, 1); });
      await page.evaluate(() => { const app = window as unknown as Outer; app.clock = 40; app.apply(); });
      expect([await top(frame, "#text"), await frame.evaluate(() => getComputedStyle(document.body).color)]).toEqual([40, "rgb(1, 2, 3)"]);
    });

    it("settles for the frame below the clock if the page is short in one layout and long in the other", async () => {
      const { stays } = await show("between");
      await pause(1200);
      const answers = await stays();
      expect(answers).toEqual([true, false, true]);
      await pause(1000);
      expect(await stays()).toEqual(answers);
    });

    it.each(["screen", "short", "almost", "placed", "fixed"])("says once that the page %j needs the frame below the clock", async name => {
      const { frame, stays } = await show(name);
      await pause(900);
      expect([await stays(), await padding(frame)]).toEqual([[true], "0px"]);
    });

    it("says so for a header that keeps its place, and takes it back when the header is gone", async () => {
      const { frame, stays } = await show("sticky");
      expect(await stays()).toEqual([false]);
      await scroll(frame, 300, 400, 500);
      expect(await stays()).toEqual([false, true]);
      await frame.$eval("#bar", node => { (node as HTMLElement).style.transform = "translateY(-100%)"; });
      await scroll(frame, 600, 700);
      expect(await stays()).toEqual([false, true]);
      await frame.$eval("#bar", node => node.remove());
      await scroll(frame, 800);
      expect([await stays(), await padding(frame)]).toEqual([[false, true, false], CLOCK + "px"]);
    });

    const quiet = () => pause(1800); // a page looks again by itself while it starts
    const tap = async (frame: Frame, id: string) => { await frame.$eval(id, node => (node as HTMLElement).click()); await pause(600); };
    it("keeps a dialog over the screen below the clock, and the place of the page behind it", async () => {
      const { frame, stays } = await show("dialog");
      await quiet();
      await scroll(frame, 100);
      await tap(frame, "#open");
      expect([await stays(), await top(frame, "#box"), await padding(frame)]).toEqual([[false, true], 0, "0px"]);
      await tap(frame, "#close");
      expect([await stays(), await padding(frame), await frame.evaluate(() => scrollY)]).toEqual([[false, true, false], CLOCK + "px", 100]);
      await tap(frame, "#open");
      await tap(frame, "#close");
      expect(await stays()).toEqual([false, true, false, true]);
    });

    it("sees a dialog that slides in, and stays there when it only slides away", async () => {
      const { frame, stays } = await show("sheet");
      await quiet();
      await tap(frame, "#open");
      expect(await stays()).toEqual([false, true]);
      await tap(frame, "#close");
      expect(await stays()).toEqual([false, true]);
    });

    it.each(["behind", "table"])("lets the page %j scroll away under the clock", async name => {
      const { frame, stays } = await show(name);
      await scroll(frame, 300, 303, 340, 500);
      expect(await stays()).toEqual([false]);
    });

    it("tells a page apart again that grows after it has loaded", async () => {
      const { frame, stays } = await show("screen");
      expect(await stays()).toEqual([true]);
      await frame.evaluate(html => document.body.insertAdjacentHTML("beforeend", html), text(50));
      await pause(500);
      expect([await stays(), await padding(frame)]).toEqual([[true, false], CLOCK + "px"]);
    });
  });

  describe("a renewed address", () => {
    it("reaches later files and links, and leaves the page as it is", async () => {
      const { frame, send } = await show("form");
      await frame.type("#name", "Half a na");
      await send(renew(origin + NEW));
      expect(await base(frame)).toBe(origin + NEW);
      await frame.evaluate(() => { const picture = new Image(); picture.src = "a.png"; });
      await frame.click("#jump");
      await pause();
      expect(asked).toContain(NEW + "a.png");
      expect(await top(frame, "#part")).toBe(CLOCK);
      expect(await frame.$eval("#name", node => (node as HTMLInputElement).value)).toBe("Half a na");
      await scroll(frame, 0);
      await frame.click("#more");
      await pause();
      expect(asked).toContain(NEW + "more.html");
      expect(await frame.$eval("h1", node => node.textContent)).toBe("More");
    });

    it("can follow another one, and keeps the folder that a page starts in", async () => {
      const { frame, send } = await show("folder/form");
      await send(renew(origin + NEW));
      expect(await base(frame)).toBe(origin + NEW + "folder/");
      await send(renew(origin + OLD));
      expect(await base(frame)).toBe(origin + OLD + "folder/");
    });

    it("counts only for the same server, mount path and artifact", async () => {
      const { frame, send } = await show("form"), key = "v3.new";
      for (const url of [
        `https://elsewhere.example.net${NEW}`, NEW, origin.replace("127.0.0.1", "localhost") + NEW, `${origin}/api/preview/trip~${key}/`,
        `${origin}${MOUNT}/api/preview/trips~${key}/`, `${origin}${MOUNT}/api/preview/other~${key}/`, `${origin}${MOUNT}/api/preview/trip/`,
        `${origin}${OLD}../other~${key}/`, `${origin}${MOUNT}/api/preview/trip~${key}/../../x/`, origin + NEW + "?a=1", origin + NEW + "#a", origin + NEW + "more/",
        origin + NEW.slice(0, -1), "javascript:alert(1)", "", null, 5, [origin + NEW], { href: origin + NEW },
      ]) await send(renew(url));
      expect(await base(frame)).toBe(origin + OLD);
    });

    it("leaves a <base> alone that the page changed, took out or brought itself", async () => {
      const { frame, send } = await show("form");
      await frame.evaluate(() => { document.querySelector("base")!.href = "https://pictures.example.net/"; });
      await send(renew(origin + NEW));
      expect(await base(frame)).toBe("https://pictures.example.net/");
      await frame.evaluate(() => { document.querySelector("base")!.remove(); document.head.insertAdjacentHTML("beforeend", `<base href="${location.href}">`); });
      await send(renew(origin + NEW));
      expect(await base(frame)).toBe(origin + OLD + "form.html");
    });
  });

  it("listens only to the page around it, at the server's own address", async () => {
    const other = await show("form", { from: origin.replace("127.0.0.1", "localhost") }), anyone = await show("form", { query: "?anyone" }), own = await show("form", { answers: false });
    for (const { send } of [other, anyone]) { await send(space(CLOCK)); await send(renew(origin + NEW)); }
    await own.frame.evaluate((...messages) => { for (const message of messages) postMessage(message, "*"); }, space(CLOCK), renew(origin + NEW));
    await pause();
    for (const { frame, stays } of [other, anyone, own]) expect([await padding(frame), await base(frame), await stays()]).toEqual(["0px", origin + OLD, []]);
  });

  it("does nothing until it is asked", async () => {
    const { page, frame } = await show("sticky", { answers: false });
    await scroll(frame, 300, 400);
    // Light or dark comes from the system, so nobody has to ask for it.
    expect(await frame.evaluate(() => [document.adoptedStyleSheets.length, document.documentElement.getAttributeNames()])).toEqual([0, ["data-theme", "data-artifact-theme"]]);
    expect(new Set(await page.evaluate(() => (window as unknown as Outer).heard))).toEqual(new Set(["artifact:platform-navigation-ready", "__artifactCanvas", "artifact:preview-scroll"]));
  });
});
