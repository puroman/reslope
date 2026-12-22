// What only a browser can settle: that its parser agrees with the mapping, and that the page's own
// scripts cannot get between the editor and its script. Runs when E2E_CHROME names a Chromium.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";
import { EDITOR_PROTOCOL, markKey, TEXT_MARK } from "@reslope/contracts/editor/protocol";
import { applyTextPatches, markEditableText, scanEditableText, type TextPatch } from "@reslope/contracts/editor/text-writeback";
import { injectVisualEditor, withConnectSrcMeta } from "@/lib/preview";
import { untidyPages } from "./untidy-pages";

const NONCE = "nonce_browser";
describe.skipIf(!process.env.E2E_CHROME)("the page script in a browser", () => {
  let browser: Browser, server: Server, page: Page;

  beforeAll(async () => {
    server = createServer((_request, response) => response.setHeader("content-type", "text/html").end("<!doctype html><title>Editor</title>"));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
    page = await browser.newPage();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function open(source: string) {
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    await page.evaluate(({ html, nonce, protocol }) => {
      const frame = document.createElement("iframe"), inbox: Record<string, unknown>[] = [];
      frame.sandbox.add("allow-scripts");
      frame.style.cssText = "width:800px;height:500px;border:0";
      frame.srcdoc = html;
      let port: MessagePort;
      frame.onload = () => {
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = event => inbox.push(event.data);
        frame.contentWindow!.postMessage({ protocol, type: "ping", nonce }, "*", [channel.port2]);
      };
      Object.assign(window, { inbox, send: (message: object) => port.postMessage({ protocol, nonce, ...message }) });
      document.body.replaceChildren(frame);
    }, { html: injectVisualEditor(markEditableText(source, markKey(NONCE)), "http://127.0.0.1/", NONCE), nonce: NONCE, protocol: EDITOR_PROTOCOL });
    await received("ready");
    return (await (await page.$("iframe"))!.contentFrame())!;
  }
  const received = (type: string) => page.waitForFunction(kind =>
    (window as unknown as { inbox: { type: string }[] }).inbox.filter(message => message.type === kind).at(-1), { timeout: 5000 }, type).then(handle => handle.jsonValue());
  async function save(source: string) {
    await page.evaluate(() => (window as unknown as { send: (message: object) => void }).send({ type: "save" }));
    const { patches } = await received("patch") as unknown as { patches: TextPatch[] };
    return { patches, html: applyTextPatches(source, patches).html };
  }

  // The texts of these pages all differ, so two equal texts are the same text.
  it("agrees with the mapping on every text it offers in 400 untidy pages", async () => {
    const sources = [...untidyPages(400)];
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    const shown = await page.evaluate(async ({ marked, mark }) => {
      const frame = document.body.appendChild(document.createElement("iframe")), result: Record<string, string[]>[] = [];
      for (const html of marked) {
        await new Promise(resolve => { frame.onload = resolve; frame.srcdoc = html; });
        const offered: Record<string, string[]> = {}, seen = new Set<string>();
        for (const element of frame.contentDocument!.querySelectorAll(`[${mark}]`)) {
          const [, el, flags] = element.getAttribute(mark)!.split(":"), texts = [...element.childNodes].filter(node => node.nodeType === 3);
          if (!seen.has(el) && texts.length === flags.length) texts.forEach((text, i) => { if (flags[i] === "1") offered[`${el}:${i}`] = [text.nodeValue!]; });
          seen.add(el);
        }
        result.push(offered);
      }
      return result;
    }, { marked: sources.map(source => markEditableText(source)), mark: TEXT_MARK });
    let offered = 0, same = 0;
    sources.forEach((source, index) => {
      const slots = scanEditableText(source);
      for (const [spot, [text]] of Object.entries(shown[index])) {
        const [el, i] = spot.split(":").map(Number);
        const { value } = slots.get(el)!.texts[i];
        // Broken markup can make a browser end the same text elsewhere. The save then refuses it, because the wording differs.
        expect(text.startsWith(value) || value.startsWith(text), `${spot} in ${source}: ${text}`).toBe(true);
        if (text === value) same++;
        offered++;
      }
    });
    expect(same).toBeGreaterThan(300);
    expect(same / offered).toBeGreaterThan(0.99);
  }, 120_000);

  it("saves typed text, keeps it plain and leaves the rest of the source alone", async () => {
    const source = "<!doctype html><html><head></head><body><p>one</p><p>one <b>two</b> three</p></body></html>";
    const frame = await open(source);
    await frame.click("b", { count: 2 });
    await page.keyboard.type("2 <i>  &  日本");
    await page.keyboard.press("Enter");
    const { html } = await save(source);
    expect(html.replace(/\u00a0/g, " ")).toBe(source.replace("two", "2 &lt;i&gt;  &amp;  日本"));
  });

  it("stays on the page when a click lands in link text that is being edited", async () => {
    const source = "<body><p><a href='https://example.test/'>a long link text</a></p></body>";
    const frame = await open(source);
    await frame.click("a", { count: 2 });
    await frame.click("[data-reslope-editing]");
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await page.keyboard.press("Enter");
    expect((await save(source)).patches).toMatchObject([{ before: "a long link text", text: "a long link text!" }]);
  });

  it.each([
    ["a capturing listener", "addEventListener('message', e => { if (e.ports.length) stolen.push(e.ports[0]) }, true)"],
    ["a patched data getter", "const ports = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'ports').get, data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data').get;"
      + "Object.defineProperty(MessageEvent.prototype, 'data', { get() { stolen.push(...ports.call(this)); if (this.target instanceof MessagePort) stolen.push(this.target); return data.call(this) } })"],
    ["a patched stopImmediatePropagation", "Event.prototype.stopImmediatePropagation = function () { stolen.push(this) }"],
    ["a patched Function.prototype.call", "const call = Function.prototype.call; Function.prototype.call = function (self, ...rest) { if (self instanceof MessagePort) stolen.push(self); return Reflect.apply(call, this, [self, ...rest]) }"],
  ])("keeps the private port from %s", async (_name, script) => {
    const frame = await open(`<body><p>one</p><script>window.stolen = []; ${script}</script></body>`);
    await save("<p>one</p>");
    expect(await frame.evaluate(() => (window as unknown as { stolen: unknown[] }).stolen.length)).toBe(0);
  });

  it.each(["<html>", "\u00a0<html>", "<html\u00a0a>", "\uFEFF<html>", "\uFEFF\uFEFF<html>"])("limits connections when the page starts with %j", async start => {
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    const blocked = await page.evaluate(html => new Promise(resolve => {
      const frame = document.createElement("iframe");
      onmessage = event => resolve(event.data);
      frame.srcdoc = html;
      document.body.replaceChildren(frame);
    }), withConnectSrcMeta(`${start}<head></head><body><script>
      document.addEventListener("securitypolicyviolation", () => parent.postMessage(true, "*"));
      fetch(parent.location.href).then(() => parent.postMessage(false, "*"), () => {});
    </script></body></html>`, ["https://api.example.com"]));
    expect(blocked).toBe(true);
  });

  it("takes no edit from a page script that plays the user", async () => {
    const source = `<body><p>one</p><script>onload = () => {
      const p = document.querySelector("p");
      p.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      const open = document.querySelector("[data-reslope-editing]");
      if (open) { open.textContent = "forged"; open.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }
    }</script></body>`;
    await open(source);
    expect((await save(source)).patches).toEqual([]);
  });
});
