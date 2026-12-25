import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const editor = `<textarea>Saved source</textarea><button>Download saved version</button><p id="status"></p>
<script src="/bundle.js"></script><script>
  window.unloadChecks = 0;
  const statusLine = document.querySelector("#status");
  document.querySelector("textarea").oninput = () => {
    window.onbeforeunload = event => {
      window.unloadChecks++;
      event.preventDefault();
      event.returnValue = "";
    };
  };
  document.querySelector("button").onclick = async () => {
    const request = (url, init) => fetch(url, { ...init, headers: { "x-edit-token": "private-header" } });
    await DownloadFlow.downloadSite(request, "site", "version",
      () => { statusLine.textContent = "failed"; });
    statusLine.textContent = "handed off";
  };
</script>`;

async function downloadScript() {
  const result = await build({
    configFile: false, logLevel: "silent",
    resolve: { alias: { "@": resolve("src") } },
    define: { "process.env.RESLOPE_BASE_PATH": JSON.stringify("") },
    build: { write: false, lib: { entry: resolve("packages/ui/reader/download.ts"), name: "DownloadFlow", formats: ["iife"] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const script = "output" in bundle && bundle.output.find(file => file.type === "chunk");
  if (!script) throw new Error("Missing download script");
  return script.code;
}

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  return "http://127.0.0.1:" + address.port;
}

describe.skipIf(!process.env.E2E_CHROME)("Downloading a saved version while editing", () => {
  const archive = Buffer.alloc(256 * 1024, 71);
  const firstChunk = 32768;
  const object = "/saved.zip?signature=private";
  const storageRequests: unknown[] = [];
  const appRequests: unknown[] = [];
  let browser: Browser, app: Server, storage: Server, origin: string, directory: string;
  let response: ServerResponse | undefined;
  let failure: number;
  let page: Page;

  beforeAll(async () => {
    const script = await downloadScript();
    storage = createServer((request, reply) => {
      const { authorization, referer, "x-edit-token": editToken } = request.headers;
      storageRequests.push({ path: request.url, authorization, referer, editToken });
      if (failure) {
        reply.writeHead(failure, { "content-type": "text/html" });
        reply.end('<script>parent.document.querySelector("textarea").value="lost"</script>Storage error');
        return;
      }
      reply.writeHead(200, {
        "content-type": "application/zip", "content-disposition": 'attachment; filename="saved.zip"',
        "content-length": archive.length,
      });
      reply.write(archive.subarray(0, firstChunk));
      response = reply;
    });
    const bucket = await listen(storage);
    app = createServer((request, reply) => {
      if (request.url?.startsWith("/api/v1/artifacts/")) {
        appRequests.push({ path: request.url, token: request.headers["x-edit-token"] });
        reply.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ url: bucket + object }));
      } else if (request.url === "/bundle.js") {
        reply.writeHead(200, { "content-type": "text/javascript" }).end(script);
      } else {
        reply.writeHead(200, { "content-type": "text/html" }).end(editor);
      }
    });
    origin = await listen(app);
    directory = await mkdtemp(join(tmpdir(), "native-download-"));
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 60_000);

  beforeEach(async () => {
    storageRequests.length = appRequests.length = 0;
    response = undefined;
    failure = 0;
    page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  });

  afterEach(async () => {
    if (response && !response.writableEnded) response.end();
    await page?.close();
  });

  afterAll(async () => {
    await browser?.close();
    for (const server of [app, storage]) {
      if (!server) continue;
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  async function start() {
    const session = await browser.target().createCDPSession();
    await session.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: directory, eventsEnabled: true });
    const events = { started: false, completed: false, dialogs: 0 };
    session.on("Browser.downloadWillBegin", () => { events.started = true; });
    session.on("Browser.downloadProgress", event => { if (event.state === "completed") events.completed = true; });
    page.on("dialog", dialog => { events.dialogs++; void dialog.dismiss(); });
    await page.goto(origin);
    await page.type("textarea", " Unsaved draft");
    await page.click("button");
    return { events, session };
  }

  async function expectDraft(events: { dialogs: number }) {
    expect(page.url()).toBe(origin + "/");
    expect(await page.$eval("textarea", input => input.value)).toContain("Unsaved draft");
    expect(await page.evaluate(() => Reflect.get(window, "unloadChecks"))).toBe(0);
    expect(events.dialogs).toBe(0);
    expect(appRequests).toEqual([{ path: "/api/v1/artifacts/site/download?version=version&delivery=direct", token: "private-header" }]);
    expect(storageRequests).toEqual([{ path: object, authorization: undefined, referer: undefined, editToken: undefined }]);
  }

  it("hands off before the complete archive arrives and saves every byte", async () => {
    const { session, events } = await start();
    try {
      await expect.poll(() => events.started).toBe(true);
      expect(events.completed).toBe(false);
      expect(response).toBeTruthy();
      await page.waitForFunction(() => document.querySelector("#status")?.textContent === "handed off");
      response!.end(archive.subarray(firstChunk));
      await expect.poll(() => events.completed).toBe(true);
      expect(await readFile(join(directory, "saved.zip"))).toEqual(archive);
      await expectDraft(events);
    } finally { await session.detach(); }
  });

  it.each([403, 404])("leaves the draft alone when storage returns %i", async status => {
    failure = status;
    const { session, events } = await start();
    try {
      await page.waitForFunction(() => document.querySelector("#status")?.textContent === "failed");
      expect(events.started).toBe(false);
      await expectDraft(events);
    } finally { await session.detach(); }
  });
});
