import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { createSite, renameSite, replaceSiteContent } from "@/lib/sites";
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

    it.each(["the answer is lost", "the server refuses"])("tries again with the same file when %s", async why => {
      await page.goto(origin);
      if (why === "the server refuses") api.refuse(isPost("/api/v1/artifacts"), 401, { error: "Sign in again" });
      else api.loseAnswer(isPost("/api/v1/artifacts"));
      await chooseFile(await save("kept.html", "<title>Kept</title>"));
      await failed();
      await press("Try again");
      await published();
      expect(await api.publishedTitles()).toEqual(["Kept"]);
    });

    it("puts the message away without sending anything", async () => {
      await page.goto(origin);
      api.refuse(isPost("/api/v1/artifacts"), 503, { error: "Try later" });
      await chooseFile(await save("away.html", "<title>Away</title>"));
      await failed();
      await press("Close");
      await page.waitForSelector(".inline-upload-feedback", { hidden: true });
      expect(await api.publishedTitles()).toEqual([]);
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
    await says("You have 3 of 3 artifacts");
    await press("Try again");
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
    // The address of a view, or of an open comment, is not another page.
    await page.evaluate(() => history.replaceState({}, "", "/?scope=owned"));
    expect(await page.evaluate(() => location.search)).toBe("?scope=owned");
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
    expect(await line()).toBe("trail-guide.html18 KB");
    await cancel();
    await (await dragOver(640, 600, await folder("orchard"))).drop();
    expect(await line()).toBe("orchard52 B");
    await cancel();
    await page.$eval("input[type=file]", input => {
      const chosen = new DataTransfer();
      for (const name of ["one.html", "two.html"]) chosen.items.add(new File(["12345"], name));
      Object.assign(input, { multiple: true, files: chosen.files });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(await line()).toBe("2 files10 B");
    await cancel();
    expect(api.count(exchange => exchange.method !== "GET")).toBe(0);
  });

  it("says who will be able to open the upload", async () => {
    const file = await save("audience.html", "<h1>Who</h1>");
    let library: object = {}, own = "", who = "", workspaces = 1;
    await page.setRequestInterception(true);
    page.on("request", request => {
      const url = new URL(request.url());
      const answer = (body: unknown) => void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (!own || !url.pathname.startsWith("/api/v1/me/sharing/")) void request.continue();
      else if (url.pathname.endsWith("/scopes")) answer(library);
      else answer(url.searchParams.get("tenantId") === "team a" ? { policy: { audience: own } } : { defaultTenant: { id: "team a", name: "Studio", disabledAt: null }, tenants: Array(workspaces).fill({}), policy: { audience: "public" } });
    });
    const sentence = async (wanted: string) => {
      await page.goto(origin + who);
            await pick(() => page.click(".home-upload-trigger"), file);
      await page.waitForFunction(text => document.querySelector('[role="dialog"][data-open] [role=status]')?.textContent === text, {}, wanted);
    };
    await sentence("");
    who = "/?account=ann";
    own = "private";
    await sentence("Only you and administrators will be able to open it.");
    own = "tenant";
    await sentence("Members of this workspace will be able to open it.");
    workspaces = 2;
    await sentence("Members of Studio will be able to open it.");
    own = "login";
    await sentence("Signed-in users will be able to open it.");
    who = "/?guest";
    await sentence("Only you and administrators will be able to open it.");
    who = "/?account=ann";
    library = { enabled: true, policy: { audience: "anyone" } };
    await sentence("Anyone with the link will be able to open it.");
  });

  it("asks again when the server says that the access has changed, and never uploads without knowing it", async () => {
    const file = await save("audience.html", "<h1>Who</h1>"), upload = '[role="dialog"][data-open] .ds-dialog-foot button:last-child';
    let own = "private", works = false, reads = 0, late = () => {};
    const agreed: (string | null)[] = [];
    await page.setRequestInterception(true);
    page.on("request", request => {
      const url = new URL(request.url()), answer = (status: number, body: unknown) => void request.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (request.method() === "POST" && url.pathname === "/api/v1/artifacts") {
        const access = url.searchParams.get("expected_access");
        agreed.push(access);
        if (!works) answer(503, { error: "Busy" });
        else if (access === `a:${own}`) answer(201, { slug: "who", versionId: "one" });
        else answer(409, { code: "access_changed", error: "Changed" });
      } else if (!url.pathname.startsWith("/api/v1/me/sharing/")) void request.continue();
      else if (url.searchParams.has("tenantId") && ++reads === 2) late = () => answer(200, { policy: { audience: "anyone" } });
      else answer(works ? 200 : 401, url.pathname.endsWith("/scopes") ? {} : url.searchParams.has("tenantId") ? { policy: { audience: own } }
        : { defaultTenant: { id: "a", name: "Studio", disabledAt: null }, tenants: [{}] });
    });
    const asks = (wanted: string) => page.waitForFunction(text => document.querySelector('[role="dialog"][data-open] [role=status]')?.textContent === text, {}, wanted);
    await page.goto(origin + "/?account=ann");
    await pick(() => page.click(".home-upload-trigger"), file);
    await page.waitForSelector('[role="dialog"] [role="alert"]');
    expect(await page.$eval(upload, button => (button as HTMLButtonElement).disabled)).toBe(true);
    works = true;
    await page.$eval('[role="dialog"] .ds-banner button', button => { (button as HTMLElement).click(); (button as HTMLElement).click(); });
    await asks("Only you and administrators will be able to open it.");
    await page.waitForFunction(selector => document.activeElement === document.querySelector(selector), {}, upload);
    // What counts is the sentence at the press, not an answer that arrives while the question closes.
    await expect.poll(() => reads).toBe(2);
    // The first try fails, and the access changes before the second.
    works = false;
    await page.keyboard.press("Enter");
    late();
    await failed();
    works = true;
    own = "anyone";
    await page.locator(".inline-upload-feedback .ds-banner button").click();
    await asks("Anyone with the link will be able to open it.");
    expect(await page.$eval('[role="dialog"] h2', title => title.textContent)).toBe("Who can open it has changed");
    expect(await page.$(".inline-upload-feedback")).toBeNull();
    expect(await page.$eval('[role="dialog"]', dialog => dialog.contains(document.activeElement))).toBe(true);
    await page.locator(upload).click();
    await published();
    expect(agreed).toEqual(["a:private", "a:private", "a:anyone"]);
  });

  describe("when the access changes while the question is open", () => {
    const upload = '[role="dialog"][data-open] .ds-dialog-foot button:last-child', status = '[role="dialog"][data-open] [role=status]';
    let own: string, known: boolean, slow: Promise<void> | undefined, agreed: (string | null)[];
    beforeEach(async () => {
      [own, known, slow, agreed] = ["private", true, undefined, []];
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      await page.setRequestInterception(true);
      page.on("request", request => {
        const url = new URL(request.url()), answer = (status: number, body: unknown) => void request.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (request.method() === "POST" && url.pathname === "/api/v1/artifacts") {
          agreed.push(url.searchParams.get("expected_access"));
          if (agreed.at(-1) === `a:${own}`) answer(201, { slug: "who", versionId: "one" });
          else answer(409, { code: "access_changed", error: "Changed" });
        } else if (!url.pathname.startsWith("/api/v1/me/sharing/")) void request.continue();
        else void Promise.resolve(slow).then(() => answer(known ? 200 : 500, url.pathname.endsWith("/scopes") ? {} : url.searchParams.has("tenantId") ? { policy: { audience: own } }
          : { defaultTenant: { id: "a", name: "Studio", disabledAt: null }, tenants: [{}] }));
      });
      await page.goto(origin + "/?account=ann");
    });
    const says = (text: string) => page.waitForFunction((place, wanted) => document.querySelector(place)?.textContent === wanted, {}, status, text);

    const at = () => page.evaluate(() => document.activeElement?.getAttribute("role") ?? document.activeElement?.textContent);
    it("uploads with Enter once it says who can open it, and never closes with it", async () => {
      let answered = () => {};
      slow = new Promise(resolve => { answered = resolve; });
      await pick(() => page.click(".home-upload-trigger"), await save("enter.html", "<h1>Enter</h1>"));
      await expect.poll(at).toBe("dialog");
      await page.keyboard.press("Enter");
      answered();
      await expect.poll(at).toBe("Upload");
      own = "anyone";
      await page.keyboard.press("Enter");
      await says("Anyone with the link will be able to open it.");
      // The second question has something new to read, so the keyboard waits.
      await page.waitForSelector(upload + ":enabled");
      expect(await at()).toBe("dialog");
      await page.keyboard.press("Enter");
      expect(agreed).toEqual(["a:private"]);
      await page.focus(upload);
      await page.keyboard.press("Enter");
      await published();
      expect(agreed).toEqual(["a:private", "a:anyone"]);
    });

    it("leaves the keyboard where the person has put it", async () => {
      let answered = () => {};
      slow = new Promise(resolve => { answered = resolve; });
      await pick(() => page.click(".home-upload-trigger"), await save("moved.html", "<h1>Moved</h1>"));
      await expect.poll(at).toBe("dialog");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      expect(await at()).toBe("Cancel");
      answered();
      await page.waitForSelector(upload + ":enabled");
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(await at()).toBe("Cancel");
    });

    it("does not take the second press of a double tap for a yes", async () => {
      await pick(() => page.click(".home-upload-trigger"), await save("private.html", "<h1>Private</h1>"));
      await page.waitForSelector(upload + ":enabled");
      own = "anyone";
      const { x, y } = await (await page.$(upload))!.clickablePoint();
      await page.mouse.click(x, y);
      await says("Anyone with the link will be able to open it.");
      for (let press = 0; press < 3; press++) { await page.mouse.click(x, y); await new Promise(resolve => setTimeout(resolve, 100)); }
      expect(agreed).toEqual(["a:private"]);
      await page.waitForSelector(upload + ":enabled");
      await page.click(upload);
      await published();
      expect(agreed).toEqual(["a:private", "a:anyone"]);
    });

    it.each(["{}", ""])("does not go on without a readable answer about who can open it: %j", async body => {
      let broken = true;
      page.removeAllListeners("request");
      page.on("request", request => {
        const url = new URL(request.url()), answer = (text: string) => void request.respond({ status: 200, contentType: "application/json", body: text });
        if (!url.pathname.startsWith("/api/v1/me/sharing/")) void request.continue();
        else if (url.pathname.endsWith("/scopes")) answer("{}");
        else if (url.searchParams.has("tenantId")) answer(JSON.stringify({ policy: { audience: own } }));
        else { answer(broken ? body : JSON.stringify({ defaultTenant: { id: "a", name: "Studio", disabledAt: null }, tenants: [{}] })); broken = false; }
      });
      await pick(() => page.click(".home-upload-trigger"), await save("unreadable.html", "<h1>Who</h1>"));
      await page.waitForSelector('[role="dialog"] [role="alert"]');
      expect(await page.$eval(upload, button => (button as HTMLButtonElement).disabled)).toBe(true);
      await page.click('[role="dialog"] .ds-banner button');
      await says("Only you and administrators will be able to open it.");
    });

    it("keeps the reason of a refusal when the button is pressed twice", async () => {
      await page.setViewport({ width: 375, height: 800, hasTouch: true, isMobile: true });
      page.removeAllListeners("request");
      page.on("request", request => {
        if (request.method() === "POST") void request.respond({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Not allowed" }) });
        else if (request.url().endsWith("/scopes")) void request.respond({ status: 200, contentType: "application/json", body: "{}" });
        else if (request.url().includes("tenantId")) void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ policy: { audience: own } }) });
        else if (request.url().includes("/me/sharing/")) void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ defaultTenant: { id: "a", name: "Studio", disabledAt: null }, tenants: [{}] }) });
        else void request.continue();
      });
      await pick(() => page.$eval(".home-upload-trigger", trigger => (trigger as HTMLElement).click()), await save("twice.html", "<h1>Twice</h1>"));
      await page.waitForSelector(upload + ":enabled");
      const { x, y } = await (await page.$(upload))!.clickablePoint();
      await page.touchscreen.tap(x, y);
      await failed();
      const under = await page.evaluate((x, y) => document.elementFromPoint(x, y)?.closest("button")?.ariaLabel, x, y);
      expect(under).toBe("Close");
      await page.touchscreen.tap(x, y);
      await new Promise(resolve => setTimeout(resolve, 600));
      expect(await page.$eval(".inline-upload-feedback [role=alert]", alert => alert.textContent)).toContain("Not allowed");
      await page.touchscreen.tap(x, y);
      await page.waitForSelector(".inline-upload-feedback", { hidden: true });
    });

    it("does not take a key that is held down on Try again for a yes", async () => {
      known = false;
      await pick(() => page.click(".home-upload-trigger"), await save("held.html", "<h1>Held</h1>"));
      await page.waitForSelector('[role="dialog"] .ds-banner button');
      [known, own] = [true, "anyone"];
      await page.focus('[role="dialog"] .ds-banner button');
      for (let press = 0; press < 30; press++) { await page.keyboard.down("Enter"); await new Promise(resolve => setTimeout(resolve, 60)); }
      await page.waitForFunction(place => document.activeElement === document.querySelector(place), {}, upload);
      expect(agreed).toEqual([]);
      await page.keyboard.up("Enter");
      await page.keyboard.press("Enter");
      await published();
      expect(agreed).toEqual(["a:anyone"]);
    });

    it("shows who can open it now, also in a small window with large text", async () => {
      await page.setViewport({ width: 320, height: 568 });
      await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: 32 } });
      await pick(() => page.$eval(".home-upload-trigger", trigger => (trigger as HTMLElement).click()), await save("Review.html", "<h1>Review</h1>"));
      await page.waitForSelector(upload + ":enabled");
      own = "anyone";
      await page.click(upload);
      await says("Anyone with the link will be able to open it.");
      await page.waitForSelector(upload + ":enabled");
      expect(await page.$eval(status, text => { const { x, top } = text.getBoundingClientRect(); return document.elementFromPoint(x + 5, top + 5) === text; })).toBe(true);
    });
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

  describe("a new version", () => {
    const FOLDER: UploadInput = { mode: "folder", files: folderFiles({ "index.html": "<h1>First</h1>" }) };
    const open = async (content: UploadInput = FOLDER) => {
      const { site } = await createSite({ title: "Quarterly report", ...content }, { anonOwnerId: "anon_owner" });
      await page.browserContext().setCookie({ name: "reslope_anon", value: "anon_owner", domain: "127.0.0.1", path: "/", httpOnly: true, secure: false, expires: -1 } as never);
      await page.goto(`${origin}/version?slug=${site.slug}&kind=${site.kind}`);
      return site;
    };
    const versions = async (siteId: string) => Number((await rbacQuery("SELECT COUNT(*) AS n FROM versions WHERE site_id=$1", [siteId]))[0].n);
    const next = () => page.locator("#next").click();
    const choose = async (file: string) => { await pick(next, file); await page.waitForSelector('[role="dialog"][data-open]'); };
    const upload = '[role="dialog"][data-open] .ds-dialog-foot button[data-variant="primary"]', status = '[role="dialog"][data-open] [role=status]';
    /** Who can open it is the server's answer. Until it is there, a part of the question is missing and the button waits. */
    const question = async () => {
      await page.waitForSelector(upload + ":enabled");
      return page.$eval('[role="dialog"][data-open]', dialog => [dialog.querySelector("h2")!.textContent, dialog.querySelector(".upload-content")!.textContent, dialog.querySelector("[role=status]")!.textContent]);
    };
    const ready = (number: number) => says(`Version ${number} is ready`);
    const someoneElse = (slug: string, content: UploadInput = { mode: "folder", files: folderFiles({ "index.html": "<h1>Someone else</h1>" }) }) => replaceSiteContent(slug, content, testAudit());
    const writes = () => api.count(({ method }) => method !== "GET");

    it("opens the file dialog at once, asks the small question and looks like any upload", async () => {
      const site = await open(), sharing = api.hold(call => call.method === "GET" && call.path === `/api/v1/artifacts/${site.slug}/sharing`);
      await choose(await zip("second.zip", "second"));
      await sharing.arrived;
      expect(await page.$eval(status, text => text.textContent)).toBe("It becomes version 2 of “Quarterly report”.");
      expect(await page.$eval(upload, button => (button as HTMLButtonElement).disabled)).toBe(true);
      sharing.release();
      expect(await question()).toEqual(["Upload a new version", expect.stringMatching(/^second\.zip\d+ B$/),
        "It becomes version 2 of “Quarterly report”. Everyone will be able to find and open it."]);
      expect(await page.$$eval(".ds-dialog-foot button", buttons => buttons.map(button => button.textContent))).toEqual(["Cancel", "Upload"]);
      expect(await page.$("[role=dialog] [role=checkbox], [role=dialog] input")).toBeNull();
      expect(writes()).toBe(0);
      const sending = api.hold(isPut(CHUNKS));
      await confirm();
      await sending.arrived;
      await page.waitForSelector(".inline-upload-feedback [role=progressbar]");
      await says("Publishing…");
      expect(await page.$eval("#next", button => (button as HTMLButtonElement).disabled)).toBe(true);
      sending.release();
      await ready(2);
      expect(await page.$(".inline-upload-feedback, [role=dialog]")).toBeNull();
      expect(await versions(site.id)).toBe(2);
    });

    it("says that the official version stays, and leaves it", async () => {
      const site = await open();
      await rbacQuery("UPDATE sites SET official_version_id=$1 WHERE id=$2", [site.currentVersionId, site.id]);
      await page.reload();
      await choose(await zip("official.zip", "official"));
      expect((await question())[2]).toContain("The official version stays the same.");
      await confirm();
      await ready(2);
      expect((await rbacQuery("SELECT official_version_id AS id FROM sites WHERE id=$1", [site.id]))[0].id).toBe(site.currentVersionId);
    });

    it.each([
      ["single", ".html", ["report.pdf", "site.zip", "old.htm"], "one HTML file"],
      ["document", ".pdf,.pptx,.ppt,.docx,.doc", ["site.zip", "page.html"], "a document"],
      ["folder", ".zip,.rar,.7z,.tar,.tar.gz,.tgz", ["page.html", "report.pdf", "style.css"], "a folder"],
    ])("offers a %s only what can replace it, and refuses anything else before sending", async (kind, accept, others, said) => {
      await page.goto(`${origin}/version?slug=missing&kind=${kind}`);
      for (const name of others) {
        await pick(next, await save(name, "x"));
        await page.waitForFunction(said => document.querySelector(".inline-upload-feedback [role=alert]")?.textContent?.includes(said), {}, said);
        expect(await page.$$eval(".inline-upload-feedback button", buttons => buttons.map(button => button.ariaLabel ?? button.textContent))).toEqual(["Close"]);
        expect(await page.$("[role=dialog]")).toBeNull();
        await press("Close");
      }
      expect(await page.$eval("input[type=file]", input => (input as HTMLInputElement).accept)).toBe(accept);
      expect(writes()).toBe(0);
    });

    it("replaces a page with a page", async () => {
      const site = await open({ mode: "paste", html: "<h1>First</h1>" });
      await choose(await save("second.html", "<h1>Second</h1>"));
      await confirm();
      await ready(2);
      expect(await versions(site.id)).toBe(2);
    });

    it("replaces a folder that is one page with a page, as a page sent in parts becomes", async () => {
      const site = await open({ mode: "folder", files: folderFiles({ "report.html": "<h1>First</h1>" }) });
      await choose(await save("shorter.html", "<h1>Second</h1>"));
      expect(await page.$eval("input[type=file]", input => (input as HTMLInputElement).accept)).toBe(".html,.zip,.rar,.7z,.tar,.tar.gz,.tgz");
      await confirm();
      await ready(2);
      expect((await rbacQuery("SELECT entry,file_count AS files FROM versions WHERE site_id=$1 ORDER BY created_at DESC LIMIT 1", [site.id]))[0]).toMatchObject({ entry: "report.html", files: 1 });
    });

    it("replaces a single picture with a picture", async () => {
      const site = await open(), last = async () => (await rbacQuery("SELECT package_meta AS meta FROM versions WHERE site_id=$1 ORDER BY created_at DESC LIMIT 1", [site.id]))[0].meta;
      await choose(await save("Trail.zip", zipSync({ "Trail.png": Buffer.from("first") }, { level: 0 })));
      await confirm();
      await ready(2);
      await page.reload();
      await pick(next, await save("Trail.html", "<h1>No picture</h1>"));
      await page.waitForFunction(() => document.querySelector(".inline-upload-feedback [role=alert]")?.textContent?.includes("This artifact is one file. Choose a file of the same kind, or an archive."));
      expect(await page.$eval("input[type=file]", input => (input as HTMLInputElement).accept)).toBe(".png,.jpg,.jpeg,.gif,.webp,.avif,.svg,.zip,.rar,.7z,.tar,.tar.gz,.tgz");
      await press("Close");
      await choose(await save("Trail 2.png", "second"));
      await confirm();
      await ready(3);
      expect(JSON.stringify(await last())).toContain("Trail 2.png");
    });

    describe.each(["page", "archive"])("when others can open the artifact by now: %s", kind => {
      const opensTo = async (id: string, audience: string) => {
        await rbacQuery("UPDATE sites SET visibility=$1 WHERE id=$2", [audience === "anyone" ? "unlisted" : "private", id]);
        await rbacQuery("UPDATE site_sharing_state SET audience=$1 WHERE site_id=$2", [audience, id]);
      };
      const start = async () => {
        const site = await (kind === "page" ? open({ mode: "paste", html: "<h1>First</h1>" }) : open());
        await opensTo(site.id, "private");
        await choose(kind === "page" ? await save("wider.html", "<h1>Second</h1>") : await zip("wider.zip", "wider"));
        await says("The owner and everyone it is shared with will be able to open it.");
        await opensTo(site.id, "anyone");
        return site;
      };

      it("asks again", async () => {
        const site = await start();
        await confirm();
        await says("Who can open it has changed");
        await says("Anyone with the link will be able to open it. It becomes version 2");
        expect(await versions(site.id)).toBe(1);
        await confirm();
        await ready(2);
        expect(await versions(site.id)).toBe(2);
        // The refused package does not stay behind as a failed upload.
        const kept = () => rbacQuery("SELECT state FROM package_jobs WHERE target_slug=$1", [site.slug]);
        await expect.poll(kept).toEqual(kind === "page" ? [] : [{ state: "completed" }]);
      });

      it("asks once for both when someone also published a version", async () => {
        const site = await start();
        await someoneElse(site.slug, kind === "page" ? { mode: "paste", html: "<h1>Someone else</h1>" } : undefined);
        await confirm();
        await says("Anyone with the link will be able to open it. It becomes version 3");
        await says("Version 2, published since");
        expect(await versions(site.id)).toBe(2);
        await confirm();
        await ready(3);
        expect(await versions(site.id)).toBe(3);
      });
    });

    it("is published once when the answer is lost, and offers only the same upload until then", async () => {
      const site = await open();
      await choose(await zip("lost.zip", "lost"));
      api.loseAnswer(isPost(COMMIT));
      await confirm();
      await failed();
      expect(await page.$eval("#next", button => (button as HTMLButtonElement).disabled)).toBe(true);
      await press("Try again");
      await ready(2);
      expect(await versions(site.id)).toBe(2);
    });

    it("never replaces someone else's version without a new question", async () => {
      const site = await open();
      await choose(await zip("late.zip", "late"));
      await someoneElse(site.slug);
      await confirm();
      await says("Someone published a newer version");
      expect((await question())[2]).toBe("Everyone will be able to find and open it. It becomes version 3 of “Quarterly report”. Version 2, published since you chose this file, stays in the list.");
      expect(await versions(site.id)).toBe(2);
      // Once more: the second question holds no longer either.
      await someoneElse(site.slug);
      await renameSite(site.slug, "Annual report");
      await confirm();
      await says("It becomes version 4 of “Annual report”. Version 3, published since");
      expect(await versions(site.id)).toBe(3);
      await confirm();
      await ready(4);
      expect(await versions(site.id)).toBe(4);
    });

    it("stays refused while nobody knows what the newest version is", async () => {
      const site = await open();
      await choose(await zip("blind.zip", "blind"));
      await someoneElse(site.slug);
      api.refuse(({ method, path }) => method === "GET" && path.endsWith("/versions"), 503);
      await confirm();
      await says("Someone else published a new version.");
      expect(await versions(site.id)).toBe(2);
      await press("Try again");
      await says("Version 2, published since");
      expect(await versions(site.id)).toBe(2);
    });

    it("starts over when the server has forgotten the interrupted upload", async () => {
      const site = await open();
      await choose(await zip("forgotten.zip", "forgotten"));
      api.loseRequest(isPut(CHUNKS), 20);
      await confirm();
      await page.waitForSelector(".inline-upload-feedback [role=alert]", { timeout: 15_000 });
      await rbacQuery("DELETE FROM upload_sessions");
      api.reset();
      await press("Try again");
      await ready(2);
      expect(await versions(site.id)).toBe(2);
    });

    it("asks before leaving while the file is on its way, and not once the server has it", async () => {
      const site = await open();
      await choose(await zip("leaving.zip", "leaving"));
      const sending = api.hold(isPut(CHUNKS));
      await confirm();
      await sending.arrived;
      await page.click("#away");
      await page.waitForSelector('[role="alertdialog"][data-open]');
      await page.keyboard.press("Escape");
      await page.waitForSelector('[role="alertdialog"]', { hidden: true });
      // The server has the file and has not started on it.
      const queued = { versionId: "ver_x", title: "leaving.zip", status: "queued", stage: "queued", processedFiles: 0 };
      api.refuse(({ method, path }) => method === "GET" && /^\/api\/v1\/uploads\/ver_/.test(path) && api.count(isPost(COMMIT)) === 1, 200, queued, 20);
      sending.release();
      await says("You can leave this page.");
      await page.click("#away");
      await page.waitForFunction(() => location.pathname === "/elsewhere");
      expect(await versions(site.id)).toBe(1);
    });

    it("does not bring back a person who left before the server was done", async () => {
      const site = await open();
      await choose(await zip("later.zip", "later"));
      const polling = api.hold(({ method, path }) => method === "GET" && /^\/api\/v1\/uploads\/ver_/.test(path) && api.count(isPost(COMMIT)) === 1);
      await confirm();
      await polling.arrived;
      await page.click("#leave");
      polling.release();
      await expect.poll(() => versions(site.id)).toBe(2);
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(await page.evaluate(() => document.body.dataset.published)).toBeUndefined();
    });

    it("keeps the choice after the server refused an archive, and takes a corrected file of the same name", async () => {
      const site = await open();
      await choose(await save("again.zip", "not a zip"));
      await confirm();
      await failed();
      expect(await page.$$eval(".inline-upload-feedback button", buttons => buttons.map(button => button.ariaLabel ?? button.textContent))).toEqual(["Try again", "Close"]);
      await choose(await zip("again.zip", "good"));
      await confirm();
      await ready(2);
      expect(await versions(site.id)).toBe(2);
    });

    it("keeps waiting when the server is busy while it unpacks", async () => {
      const site = await open();
      await choose(await zip("busy.zip", "busy"));
      api.refuse(({ method, path }) => method === "GET" && /^\/api\/v1\/uploads\/ver_/.test(path) && api.count(isPost(COMMIT)) === 1, 429, { error: "Too many requests" });
      await confirm();
      await ready(2);
      expect(await versions(site.id)).toBe(2);
    });
  });
});
