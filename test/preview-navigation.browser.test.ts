import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import puppeteer, { type Browser, type Frame, type Page } from "puppeteer-core";
import { transformWithOxc } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { injectVisualEditor, PREVIEW_SANDBOX_CSP } from "@/lib/preview";
import { framePage } from "@/lib/viewing/page";

const programme = `<!doctype html><html><head><meta charset="utf-8">
  <style>body{margin:0}nav{position:fixed;top:0}section{height:900px}</style></head>
  <body><nav><a id="link" href="#安装">Installation</a></nav>
  <input id="draft"><section>Programme</section>
  <input name="安装"><section>Second act</section>
  <a id="named" name="安装"></a><section>Installation</section>
  <script>window.hashEvents = 0; addEventListener("hashchange", () => window.hashEvents++);</script>
  </body></html>`;
const reader = `<!doctype html><iframe referrerpolicy="no-referrer" sandbox="allow-scripts"></iframe>
  <script type="module">
    import { bindPreviewLocation, previewLocationTarget } from "/reader-bridge.js";
    const target = previewLocationTarget("/api/preview/site/?__artifact_version=v1&__artifact_data_reader=binding", location.search, "");
    const frame = document.querySelector("iframe");
    frame.dataset.deepLink = previewLocationTarget(target, "", location.hash);
    bindPreviewLocation(frame, target);
  </script>`;
const nested = "/api/preview/site/nested/page.html?v=old&r=1";
const root = "/api/preview/site~credential/";

describe.skipIf(!process.env.E2E_CHROME)("Following fragments in a sandboxed document", () => {
  let browser: Browser, page: Page, server: Server, origin: string;
  let loads = 0;

  function documentHtml(editor = false) {
    const base = origin + root;
    return editor ? injectVisualEditor(programme, base, "test-nonce")
      : framePage(programme, { root: base, mount: "", path: "index.html", reader: "*" });
  }

  beforeAll(async () => {
    const bridge = (await transformWithOxc(readFileSync(new URL("../apps/web/src/reader-preview-location.ts", import.meta.url), "utf8"), "reader-preview-location.ts")).code;
    server = createServer((request, response) => {
      const path = request.url!;
      if (path === "/reader-bridge.js") {
        response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(bridge);
        return;
      }
      response.setHeader("content-type", "text/html; charset=utf-8");
      if (path.startsWith("/api/preview/")) {
        loads++;
        response.setHeader("content-security-policy", PREVIEW_SANDBOX_CSP);
        response.end(documentHtml());
      } else response.end(path.startsWith("/reader?") ? reader : "<!doctype html><title>Catalogue</title>");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing preview port");
    origin = "http://127.0.0.1:" + address.port;
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  });

  beforeEach(async () => {
    page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  });
  afterEach(async () => { await page?.close(); });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function content() {
    const element = await page.waitForSelector("iframe");
    const frame = (await element!.contentFrame())!;
    await frame.waitForSelector("#link");
    return frame;
  }

  async function embedded(source: "url" | "srcdoc" | "editor" = "url") {
    await page.goto(origin);
    await page.evaluate(({ url, html }) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.width = "800";
      frame.height = "500";
      if (html) frame.srcdoc = html;
      else frame.src = url;
      document.body.append(frame);
    }, { url: nested, html: source === "url" ? "" : documentHtml(source === "editor") });
    return content();
  }

  const born = (frame: Frame) => frame.evaluate(() => performance.timeOrigin);
  const href = (frame: Frame, value: string) => frame.$eval("#link", (el, next) => el.setAttribute("href", next), value);
  const written = (frame: Frame) => frame.$eval("#link", el => el.getAttribute("href"));
  const scroll = (frame: Frame, y: number) => frame.evaluate(n => scrollTo(0, n), y);
  const atHash = (frame: Frame, hash: string) => frame.waitForFunction(value => location.hash === value, {}, hash);

  async function activate(frame: Frame, selector = "#link") {
    await frame.click(selector);
    // Let native navigation and the page's history listeners finish before checking the result.
    await frame.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  }

  async function atTop(frame: Frame, id = "named") {
    const offset = await frame.evaluate(name => document.getElementById(name)!.getBoundingClientRect().top, id);
    expect(Math.abs(offset)).toBeLessThan(2);
  }

  it("mirrors reader history in both directions without replacing the document", async () => {
    await page.goto(origin + "/reader?tab=filters&__artifact_data_reader=fake#first");
    const frame = await content();
    expect(await page.$eval("iframe", el => el.dataset.deepLink)).toBe(
      "/api/preview/site/?__artifact_version=v1&__artifact_data_reader=binding&tab=filters#first",
    );
    const url = new URL(frame.url());
    expect(url.hash).toBe("#first");
    expect(url.searchParams.get("tab")).toBe("filters");
    expect(url.searchParams.getAll("__artifact_data_reader")).toEqual(["binding"]);
    expect(url.searchParams.get("__artifact_version")).toBe("v1");
    const started = await born(frame);
    const outer = page.mainFrame();
    const length = await page.evaluate(() => history.length);
    await frame.evaluate(() => {
      const target = new URL(location.href);
      target.hash = "tracker";
      history.replaceState(history.state, "", target);
    });
    await atHash(outer, "#tracker");
    expect(await page.evaluate(() => history.length)).toBe(length);
    await frame.evaluate(() => { location.hash = "gallery"; });
    await atHash(outer, "#gallery");
    await page.evaluate(() => { location.hash = "outer"; });
    await atHash(frame, "#outer");
    await page.goBack();
    await atHash(frame, "#gallery");
    await page.goForward();
    await atHash(frame, "#outer");
    expect(await born(frame)).toBe(started);
  });

  it("can go back and forward in a direct preview without reloading", async () => {
    await page.goto(origin + root + "nested.html?v=old");
    const frame = page.mainFrame();
    const before = loads, start = await born(frame);
    await activate(frame);
    await href(frame, "#top");
    await activate(frame);
    await page.goBack();
    expect(await page.evaluate(() => decodeURIComponent(location.hash))).toBe("#安装");
    await page.goForward();
    expect(await page.evaluate(() => location.hash)).toBe("#top");
    expect(await born(frame)).toBe(start);
    expect(loads).toBe(before);
  });

  it.each(["url", "srcdoc"] as const)("keeps the unsaved draft on a repeated round trip in %s", async source => {
    const frame = await embedded(source);
    const initial = await frame.evaluate(() => {
      document.querySelector<HTMLInputElement>("#draft")!.value = "unsaved";
      return location.href;
    });
    const start = await born(frame), before = loads;
    await activate(frame);
    await atTop(frame);
    await scroll(frame, 300);
    await activate(frame);
    await atTop(frame);
    expect(await born(frame)).toBe(start);
    expect(await frame.$eval("#draft", el => (el as HTMLInputElement).value)).toBe("unsaved");
    expect(await frame.evaluate(() => Reflect.get(window, "hashEvents"))).toBe(1);
    expect(frame.url().split("#")[0]).toBe(initial);
    expect(loads).toBe(before);
  });

  it("lets the editor move within its srcdoc and blocks a link away", async () => {
    const frame = await embedded("editor");
    await activate(frame);
    await atTop(frame);
    const position = frame.url();
    await href(frame, "/elsewhere");
    await activate(frame);
    expect(frame.url()).toBe(position);
  });

  it("lets a table of contents match the written href in both history callbacks", async () => {
    const frame = await embedded();
    await href(frame, "#target");
    await frame.evaluate(() => {
      document.querySelector("#named")!.id = "target";
      const link = document.querySelector("#link")!;
      for (const event of ["popstate", "hashchange"]) {
        window.addEventListener(event, () => {
          const value = link.getAttribute("href")!;
          link.setAttribute("data-" + event, value);
          link.classList.toggle(event, location.hash === value);
        }, true);
      }
    });
    await activate(frame);
    expect(await frame.$eval("#link", link => ["popstate", "hashchange"].map(event => [
      link.getAttribute("data-" + event), link.classList.contains(event),
    ]))).toEqual([["#target", true], ["#target", true]]);
    await atTop(frame, "target");
  });

  it("a popstate handler can replace the short href with the complete URL", async () => {
    const frame = await embedded();
    await frame.$eval("#link", link => {
      window.addEventListener("popstate", () => link.setAttribute("href", location.href));
    });
    await activate(frame);
    expect(await written(frame)).toBe(frame.url());
  });

  it("the window can cancel a click by matching the original fragment selector", async () => {
    const frame = await embedded();
    await frame.$eval("#link", link => {
      const observer = new MutationObserver(() => link.classList.add("rewritten"));
      observer.observe(link, { attributeFilter: ["href"] });
      window.addEventListener("click", event => {
        if ((event.target as Element).closest('a[href^="#"]')) event.preventDefault();
      });
    });
    await activate(frame);
    expect(await frame.evaluate(() => [location.hash, scrollY])).toEqual(["", 0]);
    expect(await frame.$("#link.rewritten")).toBeNull();
  });

  it("a cancelled click leaves the author's last edit intact", async () => {
    const frame = await embedded();
    await frame.evaluate(() => window.addEventListener("click", event => event.preventDefault()));
    await activate(frame);
    expect(await written(frame)).toBe("#安装");
    await frame.$eval("#link", link => {
      link.addEventListener("click", () => link.setAttribute("href", "#changed"));
    });
    await activate(frame);
    expect(await written(frame)).toBe("#changed");
    expect(await frame.evaluate(() => location.hash)).toBe("");
  });

  it("cancelling at the target still works when further listeners cannot run", async () => {
    const frame = await embedded();
    const before = loads;
    await frame.$eval("#link", link => {
      link.addEventListener("click", event => {
        event.stopImmediatePropagation();
        event.preventDefault();
      });
    });
    await activate(frame);
    expect(await frame.evaluate(() => location.hash)).toBe("");
    expect(await written(frame)).toBe("#安装");
    expect(loads).toBe(before);
  });

  it.each(["target", "ancestor", "document-capture"] as const)("jumps locally when %s stops bubbling", async level => {
    const frame = await embedded();
    await frame.evaluate(where => {
      const nodes = { target: document.querySelector("#link")!, ancestor: document.querySelector("nav")!, "document-capture": document };
      nodes[where].addEventListener("click", event => event.stopPropagation(), where === "document-capture");
    }, level);
    const before = loads;
    await activate(frame);
    await atTop(frame);
    expect(frame.url()).toContain(nested + "#");
    expect(loads).toBe(before);
  });

  it.each(["svg", "area"])("a %s link reaches the named anchor without a second request", async kind => {
    const frame = await embedded();
    const picture = kind === "svg"
      ? '<svg width="100" height="40"><a href="#安装"><rect id="shape" width="100" height="40" fill="blue"/></a></svg>'
      : `<map name="plan"><area href="#安装" shape="rect" coords="0,0,100,40"></map>
         <img id="shape" width="100" height="40" usemap="#plan"
          src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='40'/%3E">`;
    await frame.$eval("nav", (nav, html) => { nav.innerHTML = html; }, picture);
    const before = loads;
    await activate(frame, "#shape");
    await atTop(frame);
    expect(loads).toBe(before);
  });

  it("Enter reveals a closed disclosure and focuses its target button", async () => {
    const frame = await embedded();
    await frame.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", '<details><summary>Tickets</summary><button id="target">Book</button></details>');
    });
    await href(frame, "#target");
    await frame.focus("#link");
    await page.keyboard.press("Enter");
    await frame.waitForSelector("button:target");
    expect(await frame.$eval("details", el => el.open)).toBe(true);
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("target");
    expect(await frame.$eval(":target", el => el.id)).toBe("target");
    // A delayed navigation handler can move focus after the button becomes the target.
    await frame.evaluate(() => new Promise<void>(resolve => setTimeout(resolve, 100)));
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("target");
  });

  it.each(["#", "#top", "#TOP", "#%74op"])("%s returns to the beginning on every click", async fragment => {
    const frame = await embedded();
    await href(frame, fragment);
    for (let click = 0; click < 2; click++) {
      await scroll(frame, 500);
      await activate(frame);
      expect(await frame.evaluate(() => scrollY)).toBe(0);
    }
  });

  it.each([
    ["#安装", "安装"],
    ["#some text", "some text"],
    ["#%zz", "%zz"],
    ["##second", "#second"],
    [" \t#space \n", "space"],
  ])("fragment spelling %j resolves to %j twice", async (fragment, id) => {
    const frame = await embedded();
    await frame.$eval("#named", (el, value) => { el.id = value; }, id);
    await href(frame, fragment);
    for (let click = 0; click < 2; click++) {
      await scroll(frame, 100);
      await activate(frame);
      await atTop(frame, id);
    }
  });

  it("the browser picks the same destination twice when both a and %61 exist", async () => {
    const frame = await embedded();
    await frame.evaluate(() => {
      document.querySelector("#named")!.id = "a";
      document.body.insertAdjacentHTML("beforeend", '<section id="%61"></section><section></section>');
    });
    await href(frame, "#%61");
    await activate(frame);
    const destination = await frame.evaluate(() => scrollY);
    expect(destination).toBeGreaterThan(900);
    await scroll(frame, 100);
    await activate(frame);
    expect(await frame.evaluate(() => scrollY)).toBe(destination);
  });
});
