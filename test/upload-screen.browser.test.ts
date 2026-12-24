import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { bookmarkletSource } from "@reslope/ui/upload/bookmarklet";
import { createSite, replaceSiteContent } from "@/lib/sites";
import type { UploadInput } from "@/lib/types";
import { folderFiles, testAudit } from "./helpers";
import { tailwind } from "./fixtures/tailwind";
import { isPost, isPut, uploadApi } from "./fixtures/upload-api";

const COMMIT = /^\/api\/v1\/uploads\/[^/]+\/commit$/, FILES = /^\/api\/v1\/uploads\/[^/]+\/files\//, CHUNKS = /^\/api\/v1\/uploads\/[^/]+\/chunks$/;

describe.skipIf(!process.env.E2E_CHROME)("Uploads in the browser", () => {
  const api = uploadApi();
  let browser: Browser, server: Server, page: Page, origin: string, directory: string;

  async function bridge(incoming: IncomingMessage, outgoing: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    try {
      const response = await api.handle(new Request(origin + incoming.url, {
        method: incoming.method, headers: incoming.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch { incoming.socket.destroy(); }
  }
  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "upload-screen-"));
    const output = await build({ configFile: false, logLevel: "silent", plugins: tailwind("test/fixtures/upload-screen.tsx"),
      define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.RESLOPE_BASE_PATH": JSON.stringify("") },
      build: { write: false, minify: false, lib: { entry: path.resolve("test/fixtures/upload-screen.tsx"), name: "UploadScreen", formats: ["iife"], cssFileName: "style" } } });
    const files = (Array.isArray(output) ? output[0] : output) as { output: { type: string; fileName: string; code?: string; source?: string }[] };
    const script = files.output.find(file => file.type === "chunk")!.code!;
    const style = files.output.filter(file => file.fileName.endsWith(".css")).map(file => file.source).join("\n");
    server = createServer((request, response) => {
      // Chrome repeats a request by itself when a reused connection breaks. That would hide a lost answer.
      response.setHeader("Connection", "close");
      if (request.url!.startsWith("/api/")) { void bridge(request, response); return; }
      const [type, body] = request.url === "/bundle.js" ? ["text/javascript", script] : request.url === "/style.css" ? ["text/css", style]
        : ["text/html", '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Uploads</title><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script></html>'];
      response.setHeader("Content-Type", type);
      response.end(body);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  beforeEach(async () => {
    api.reset();
    await rbacQuery("DELETE FROM package_jobs");
    await rbacQuery("DELETE FROM upload_sessions");
    await rbacQuery("UPDATE sites SET deleted_at=1 WHERE deleted_at IS NULL");
    await page?.close({ runBeforeUnload: false });
    page = await (await browser.createBrowserContext()).newPage();
    page.setDefaultTimeout(8000);
    await page.setViewport({ width: 1280, height: 800 });
  });

  const save = async (name: string, content: string | Uint8Array) => {
    const file = path.join(directory, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    return file;
  };
  const press = (name: string, role = "button") => page.locator(`::-p-aria([name="${name}"][role="${role}"])`).click();
  const confirm = () => page.locator('[role="dialog"][data-open] .ds-dialog-foot button[data-variant="primary"]').click();
  const says = (text: string) => page.waitForFunction(wanted => document.body.innerText.includes(wanted), {}, text);
  const published = () => page.waitForFunction(() => document.body.dataset.published);
  const submitted = () => page.waitForSelector("[data-job]", { timeout: 15_000 });
  const failed = () => page.waitForSelector(".inline-upload-feedback [role=alert]");
  async function pick(open: () => Promise<unknown>, file: string) {
    const chooser = page.waitForFileChooser();
    // Without this a key press can open the dialog before Chrome is told to hand it over.
    await page.evaluate(() => {});
    await open();
    await (await chooser).accept([file]);
  }
  const chooseFile = async (file: string) => { await pick(() => page.click(".home-upload-trigger"), file); await confirm(); };
  const folder = async (name: string) => {
    await save(`${name}/index.html`, `<title>${name}</title><h1>${name}</h1>`);
    await save(`${name}/style.css`, "h1{color:teal}");
    return path.join(directory, name);
  };
  const zip = (name: string, body: string) => save(name, zipSync({ "index.html": Buffer.from(body) }, { level: 0 }));
  async function dragOver(x: number, y: number, file: string) {
    const client = await page.createCDPSession();
    const send = (type: "dragEnter" | "dragOver" | "drop") => client.send("Input.dispatchDragEvent", { type, x, y,
      data: { items: [], files: [file], dragOperationsMask: 1 } });
    await send("dragEnter");
    await page.waitForSelector(".page-drop", { visible: true });
    await send("dragOver");
    return { drop: () => send("drop") };
  }
  const dropFolder = async (name: string) => { await (await dragOver(640, 600, name)).drop(); await confirm(); };

  describe("a lost connection", () => {
    it("publishes a page once when the answer is lost and the person tries again", async () => {
      const file = await save("report.html", "<title>Lost answer</title><h1>One</h1>");
      await page.goto(origin);
      api.loseAnswer(isPost("/api/v1/artifacts"));
      await chooseFile(file);
      await failed();
      await chooseFile(file);
      await published();
      expect(await api.publishedTitles()).toEqual(["Lost answer"]);
    });

    it("publishes a folder once when the answer to its commit is lost", async () => {
      const site = await folder("lost-commit");
      await page.goto(origin);
      api.loseAnswer(isPost(COMMIT));
      await dropFolder(site);
      await failed();
      await dropFolder(site);
      await submitted();
      expect(await api.publishedTitles()).toHaveLength(1);
    });

    it("finishes a folder after one of its files is cut off", async () => {
      const site = await folder("cut-file");
      await page.goto(origin);
      api.loseRequest(isPut(FILES));
      await dropFolder(site);
      await submitted();
      expect(await api.publishedTitles()).toHaveLength(1);
    });

    it("publishes the page from the bookmarklet once when the answer is lost", async () => {
      await page.goto(origin);
      api.loseAnswer(isPost("/api/v1/artifacts"));
      const target = browser.waitForTarget(item => item.url() === origin + "/receive");
      await page.evaluate(() => {
        const receiver = window.open("/receive")!;
        window.addEventListener("message", event => {
          if (event.data?.__reslopeReady) receiver.postMessage({ __reslopePage: { html: "<h1>Hi</h1>", title: "Open page", url: "file:///report.html" } }, location.origin);
        });
      });
      const receiver = (await (await target).page())!;
      await receiver.waitForSelector(".pfp-actions button");
      await receiver.click(".pfp-actions button");
      await receiver.waitForFunction(() => document.querySelector(".upload-error-slot")?.textContent);
      await receiver.click(".pfp-actions button");
      await receiver.waitForFunction(() => document.body.dataset.published);
      expect(await api.publishedTitles()).toEqual(["Open page"]);
    });
  });

  describe("an interrupted archive", () => {
    it("continues after the page is reloaded without sending the first part again", async () => {
      const file = await zip("large.zip", "x".repeat(5 * 1024 * 1024));
      await page.goto(origin);
      const second = api.hold(({ method, path }) => method === "PUT" && CHUNKS.test(path) && api.count(isPut(CHUNKS)) === 2);
      await chooseFile(file);
      await second.arrived;
      page.once("dialog", dialog => void dialog.accept());
      await page.reload();
      second.release();
      const sent = api.count(isPut(CHUNKS));
      await chooseFile(file);
      await submitted();
      expect(api.count(isPut(CHUNKS)) - sent).toBeLessThanOrEqual(1);
      expect(await api.publishedTitles()).toHaveLength(1);
    });

    it("does not trap a different archive of the same size on a site without HTTPS", async () => {
      await page.evaluateOnNewDocument(() => Object.defineProperty(crypto, "subtle", { value: undefined }));
      await page.goto(origin);
      api.refuse(isPost(COMMIT), 503, { error: "Try later" });
      await chooseFile(await zip("same.zip", "first"));
      await failed();
      await chooseFile(await zip("same.zip", "other"));
      await submitted();
      expect(await api.publishedTitles()).toHaveLength(1);
    });
  });

  it.each(["folder", "archive"])("publishes a %s dropped anywhere on the page", async kind => {
    const dropped = kind === "folder" ? await folder("dragged") : await zip("dragged.zip", "<title>dragged</title>");
    await page.goto(origin);
    await (await dragOver(640, 600, dropped)).drop();
    await page.waitForSelector(".page-drop", { hidden: true });
    expect(api.count(exchange => exchange.method !== "GET")).toBe(0);
    await confirm();
    await submitted();
    expect(await api.publishedTitles()).toEqual([path.basename(dropped)]);
  });

  it("refuses a dropped folder when one of its files cannot be read", async () => {
    await page.goto(origin);
    await page.evaluate(() => {
      const entry = (name: string, readable = true) => ({ isFile: true, isDirectory: false, name, fullPath: "/album/" + name,
        file: (found: (file: File) => void, failed: (error: Error) => void) => readable ? found(new File(["x"], name)) : failed(new Error("NotReadableError")) });
      const batches = [[entry("index.html"), entry("photo.png", false)], []];
      const album = { isFile: false, isDirectory: true, name: "album", fullPath: "/album", createReader: () => ({ readEntries: (found: (batch: unknown[]) => void) => found(batches.shift()!) }) };
      const dataTransfer = { types: ["Files"], files: [], items: [{ kind: "file", webkitGetAsEntry: () => album }] };
      const fire = (type: string, target: Element) => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer }));
      fire("dragenter", document.body);
      requestAnimationFrame(() => requestAnimationFrame(() => fire("drop", document.querySelector(".page-drop")!)));
    });
    await says("album/photo.png failed to upload");
    expect(await page.$('[role="dialog"]')).toBeNull();
  });

  it("puts the page back after a file is dropped on the version dialog in front of it", async () => {
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<h1>One</h1>" }) }, { anonOwnerId: "anon_owner" });
    await page.goto(`${origin}/?slug=${site.slug}`);
    const target = await page.waitForSelector(".version-file-picker");
    const { x, y, width } = (await target!.boundingBox())!;
    await (await dragOver(x + width / 2, y + 10, await zip("dropped.zip", "dropped"))).drop();
    await says("dropped.zip");
    expect(await page.$(".page-drop")).toBeNull();
  });

  it("lets people drag text into a field", async () => {
    await page.goto(origin);
    const accepted = (type: string) => page.evaluate(type => document.body.dispatchEvent(
      Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: [type], files: [], items: [] } })), type);
    expect(await accepted("text/plain")).toBe(true);
    expect(await accepted("Files")).toBe(false);
  });

  it("explains a full account and lets the person go on afterwards", async () => {
    await page.goto(origin);
    api.refuse(isPost("/api/v1/artifacts"), 403, { error: "Site limit reached", code: "quota_exceeded", details: { kind: "sites", limit: 3, used: 3, requested: 1 } });
    const file = await save("quota.html", "<title>Quota</title>");
    await chooseFile(file);
    await says("You’re using 3 of 3 sites");
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    await chooseFile(file);
    await published();
    expect(await api.publishedTitles()).toEqual(["Quota"]);
  });

  it("asks before leaving while files are on their way", async () => {
    await page.goto(origin);
    const sending = api.hold(isPut(FILES));
    await dropFolder(await folder("leaving"));
    await sending.arrived;
    await page.click("#away");
    await page.waitForSelector('[role="alertdialog"][data-open]');
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="alertdialog"]', { hidden: true });
    sending.release();
    await submitted();
    expect(await api.publishedTitles()).toHaveLength(1);
  });

  it("keeps an upload going while the person moves to another view", async () => {
    await page.goto(origin);
    const sending = api.hold(isPut(FILES));
    await dropFolder(await folder("moving"));
    await sending.arrived;
    await page.click("#yours");
    await page.waitForSelector('[data-view="yours"] .home-upload-trigger:disabled');
    await says("Publishing…");
    await page.click("#away");
    await page.waitForSelector('[role="alertdialog"][data-open]');
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="alertdialog"]', { hidden: true });
    sending.release();
    await submitted();
    await page.waitForSelector('[data-view="yours"] .home-upload-trigger:enabled');
    expect(await api.publishedTitles()).toEqual(["moving"]);
  });

  it.each([1280, 390])("opens the file dialog for one file at once, without a menu, at %i px", async width => {
    await page.setViewport({ width, height: 800 });
    await page.goto(origin);
    const [chooser] = await Promise.all([page.waitForFileChooser(), press("Upload")]);
    expect(chooser.isMultiple()).toBe(false);
    expect(await page.$eval("input[type=file]", input => (input as HTMLInputElement).accept))
      .toBe(".html,.htm,.pdf,.pptx,.ppt,.docx,.doc,.zip,.rar,.7z,.tar,.tar.gz,.tgz,application/zip");
    expect(await page.$("[role=menu], [role=menuitem], [aria-haspopup=menu]")).toBeNull();
    await chooser.cancel();
  });

  it("tells keyboard users how to upload a folder", async () => {
    await page.goto(origin);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.className)).toContain("home-upload-trigger");
    await says("Upload a file. Drop a folder on the page, or zip it.");
  });

  it("names what is about to be uploaded", async () => {
    await page.goto(origin);
    const line = () => page.waitForSelector('[role="dialog"][data-open] .upload-content').then(found => found!.evaluate(node => node.textContent));
    const cancel = async () => { await press("Cancel"); await page.waitForSelector('[role="dialog"]', { hidden: true }); };
    await pick(() => page.click(".home-upload-trigger"), await save("trail-guide.html", "x".repeat(18 * 1024)));
    expect(await line()).toBe("trail-guide.html · 18 KB");
    await cancel();
    await (await dragOver(640, 600, await folder("orchard"))).drop();
    expect(await line()).toBe("orchard · 52 B");
    await cancel();
    await page.$eval("input[type=file]", input => {
      const chosen = new DataTransfer();
      for (const name of ["one.html", "two.html"]) chosen.items.add(new File(["12345"], name));
      Object.assign(input, { multiple: true, files: chosen.files });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(await line()).toBe("2 files · 10 B");
    await cancel();
    expect(api.count(exchange => exchange.method !== "GET")).toBe(0);
  });

  it("leaves nothing behind when the person cancels before sending", async () => {
    await page.goto(origin);
    await page.focus(".home-upload-trigger");
    await pick(() => page.keyboard.press("Enter"), await save("cancelled.html", "<h1>No</h1>"));
    await page.waitForSelector('[role="dialog"][data-open]');
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    expect(api.count(exchange => exchange.method !== "GET")).toBe(0);
  });

  describe("the bookmark button", () => {
    const BUTTON = '.publish-bookmark a[draggable][href^="javascript:"]';

    it.each(["click", "Enter", "Space"] as const)("explains the drag on %s and never runs the bookmark", async how => {
      await page.goto(`${origin}/setup`);
      await page.waitForSelector(BUTTON);
      // A screen reader announces text that appears in a region it already knows.
      const status = () => page.evaluate(() => document.querySelector(".publish-bookmark [role=status]")?.textContent);
      const before = await status();
      await page.evaluate(() => { window.open = () => { document.body.dataset.ran = "true"; return window; }; });
      if (how === "click") await page.click(BUTTON);
      else { await page.focus(BUTTON); await page.keyboard.press(how); }
      // A javascript: address runs in a later task.
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 200)));
      expect(await page.evaluate(() => document.body.dataset.ran)).toBeUndefined();
      expect(page.url()).toBe(`${origin}/setup`);
      expect(before).toBe("");
      expect(await status()).toContain("Drag this button to your bookmarks bar");
    });

    it.each([false, true])("drags as the bookmark script (after a click: %s)", async clicked => {
      await page.goto(`${origin}/setup`);
      const button = (await page.waitForSelector(BUTTON))!;
      if (clicked) await button.click(); else await button.scrollIntoView();
      const client = await page.createCDPSession();
      await client.send("Input.setInterceptDrags", { enabled: true });
      const dragged = new Promise<{ mimeType: string; data: string; title?: string }[]>(resolve =>
        client.once("Input.dragIntercepted", ({ data }) => resolve(data.items)));
      const { x, y } = await button.clickablePoint();
      // Chrome hands the drag only to the session that moves the mouse.
      const mouse = (type: "mousePressed" | "mouseMoved", by = 0) => client.send("Input.dispatchMouseEvent", { type, x: x + by, y: y + by, button: "left", buttons: 1, clickCount: 1 });
      await mouse("mousePressed");
      for (const by of [5, 30, 60]) void mouse("mouseMoved", by).catch(() => {});
      const link = (await dragged).find(({ mimeType }) => mimeType === "text/uri-list")!;
      expect(decodeURI(link.data)).toBe(bookmarkletSource(origin));
      expect(link.title?.trim()).toBe("Publish this page");
    });
  });

  describe("a new version", () => {
    const FOLDER: UploadInput = { mode: "folder", files: folderFiles({ "index.html": "<h1>First</h1>" }) };
    const open = async (content: UploadInput = FOLDER) => {
      const { site } = await createSite(content, { anonOwnerId: "anon_owner" });
      await page.browserContext().setCookie({ name: "reslope_anon", value: "anon_owner", domain: "127.0.0.1", path: "/", httpOnly: true, secure: false, expires: -1 } as never);
      await page.goto(`${origin}/version?slug=${site.slug}&kind=${site.kind}`);
      return site;
    };
    const versions = async (siteId: string) => Number((await rbacQuery("SELECT COUNT(*) AS n FROM versions WHERE site_id=$1", [siteId]))[0].n);
    const enabled = (label: string) => page.waitForFunction(wanted => [...document.querySelectorAll<HTMLButtonElement>(".ds-dialog-foot button")]
      .some(button => button.textContent === wanted && !button.disabled), {}, label);
    const send = async (label = "Publish new version") => { await enabled(label); await press(label); };
    const ANY_FILE = "Choose file / ZIP / RAR / 7z / TAR / TAR.GZ / TGZ";
    const pickArchive = (file: string) => pick(() => press(ANY_FILE), file);
    const pickFolder = (name: string) => pick(() => press("Choose folder"), name);

    const dropOnDialog = async (file: string) => {
      const { x, y } = await (await page.waitForSelector(".version-file-picker"))!.clickablePoint();
      const client = await page.createCDPSession();
      for (const type of ["dragEnter", "dragOver", "drop"] as const) {
        await client.send("Input.dispatchDragEvent", { type, x, y, data: { items: [], files: [file], dragOperationsMask: 1 } });
      }
    };
    const choices = () => page.$$eval(".version-file-picker button", buttons => buttons.map(button => button.textContent));
    const accepted = async (label: string) => {
      await Promise.all([page.waitForFileChooser(), press(label)]);
      return page.$eval('[role="dialog"] input[type=file]', input => (input as HTMLInputElement).accept);
    };

    it("offers only a page for an artifact made from one file", async () => {
      const site = await open({ mode: "paste", html: "<h1>First</h1>" });
      await enabled("Cancel");
      expect(await choices()).toEqual(["Choose file"]);
      expect(await page.$eval('[role="dialog"]', dialog => dialog.textContent)).not.toContain("upload an archive");
      expect(await accepted("Choose file")).toBe(".html,.htm");
      await pick(() => press("Choose file"), await save("second.html", "<h1>Second</h1>"));
      await send();
      await says("New version published");
      expect(await versions(site.id)).toBe(2);
    });

    it("refuses a dropped folder or archive for an artifact made from one file, and sends nothing", async () => {
      const site = await open({ mode: "paste", html: "<h1>First</h1>" });
      await enabled("Cancel");
      const asked = api.log.length;
      for (const file of [await folder("dropped"), await zip("dropped.zip", "zip")]) {
        await dropOnDialog(file);
        await page.waitForFunction(() => document.querySelector('[role="dialog"] [role=alert]')?.textContent?.includes("one HTML file"));
        expect(await page.$$eval(".ds-dialog-foot button", buttons => buttons.at(-1)!.disabled)).toBe(true);
        await page.reload();
        await enabled("Cancel");
      }
      expect(api.log.slice(asked).filter(({ method }) => method !== "GET")).toEqual([]);
      await dropOnDialog(await save("third.html", "<h1>Third</h1>"));
      await send();
      await says("New version published");
      expect(await versions(site.id)).toBe(2);
    });

    it("still takes a dropped folder for a folder artifact", async () => {
      const site = await open();
      await enabled("Cancel");
      await dropOnDialog(await folder("dropped-next"));
      await send();
      await says("New version published");
      expect(await versions(site.id)).toBe(2);
    });

    it("offers a page, an archive or a folder for a folder artifact", async () => {
      await open();
      await enabled("Cancel");
      expect(await choices()).toEqual([ANY_FILE, "Choose folder"]);
      expect(await accepted(ANY_FILE)).toBe(".html,.htm,.zip,.rar,.7z,.tar,.tar.gz,.tgz");
    });

    it("offers only a document for a document", async () => {
      await page.goto(`${origin}/version?slug=document&kind=document`);
      await enabled("Cancel");
      expect(await choices()).toEqual(["Choose PDF / PowerPoint / Word"]);
      expect(await accepted("Choose PDF / PowerPoint / Word")).toBe(".pdf,.pptx,.ppt,.docx,.doc");
    });

    it("is published once when the answer is lost, and keeps the keyboard in the dialog", async () => {
      const site = await open();
      await pickFolder(await folder("next"));
      api.loseAnswer(isPost(COMMIT));
      await send();
      await send("Retry upload");
      await says("New version published");
      expect(await versions(site.id)).toBe(2);
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
    });

    it("asks for a decision when someone else published first", async () => {
      const site = await open();
      await pickFolder(await folder("late"));
      await enabled("Publish new version");
      await replaceSiteContent(site.slug, { mode: "folder", files: folderFiles({ "index.html": "<h1>Someone else</h1>" }) }, testAudit());
      await send();
      await page.waitForSelector('[role="dialog"] [role=alert] a[target=_blank]');
      expect(await versions(site.id)).toBe(2);
    });

    it("starts over when the server has forgotten the interrupted upload", async () => {
      const site = await open();
      await pickFolder(await folder("forgotten"));
      api.loseRequest(isPut(FILES), 20);
      await send();
      await page.waitForSelector('[role="dialog"] [role=alert]', { timeout: 15_000 });
      await rbacQuery("DELETE FROM upload_sessions");
      api.reset();
      await send("Retry upload");
      await says("New version published");
      expect(await versions(site.id)).toBe(2);
    });

    it("protects the next upload after the server refused an archive", async () => {
      await open();
      await pickArchive(await save("broken.zip", "not a zip"));
      await send();
      await page.waitForSelector('[role="dialog"] [role=alert]');
      await pickArchive(await zip("good.zip", "good"));
      const sending = api.hold(isPut(CHUNKS));
      await send();
      await sending.arrived;
      expect(await page.$$eval(".ds-dialog-foot button, .ds-dialog-head button", buttons => buttons.every(button => (button as HTMLButtonElement).disabled))).toBe(true);
      expect(await page.$('[role="dialog"] [role=progressbar], [role="dialog"] progress')).not.toBeNull();
      sending.release();
      await says("New version published");
    });

    it("lets the person choose a corrected file with the same name", async () => {
      await open();
      const file = await zip("again.zip", "first");
      await pickArchive(file);
      await enabled("Publish new version");
      expect(await page.$$eval("input[type=file]", inputs => inputs.every(input => !(input as HTMLInputElement).value))).toBe(true);
    });

    it("keeps waiting when the server is busy while it unpacks", async () => {
      const site = await open();
      await pickArchive(await zip("busy.zip", "busy"));
      api.refuse(({ method, path }) => method === "GET" && /^\/api\/v1\/uploads\/ver_/.test(path) && api.count(isPost(COMMIT)) === 1, 429, { error: "Too many requests" });
      await send();
      await says("New version published");
      expect(await versions(site.id)).toBe(2);
    });
  });
});
