import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { build } from "vite";
import { tailwindStyles } from "./tailwind";

const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Fixture</title><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script></html>';

/** Bundles a fixture page, serves it next to a fake API and opens a browser for it. */
export async function openScreen(entry: string, api: (request: IncomingMessage, response: ServerResponse) => Promise<void>) {
  const output = await build({ configFile: false, logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.RESLOPE_BASE_PATH": JSON.stringify("") },
    build: { write: false, minify: false, lib: { entry: path.resolve(entry), name: "Fixture", formats: ["iife"], cssFileName: "style" } } });
  const { output: files } = (Array.isArray(output) ? output[0] : output) as { output: { type: string; fileName: string; code?: string; source?: string }[] };
  const script = files.find(file => file.type === "chunk")!.code!;
  const style = [await tailwindStyles(), ...files.filter(file => file.fileName.endsWith(".css")).map(file => file.source)].join("\n");
  const server = createServer((request, response) => {
    if (request.url!.startsWith("/api/")) { void api(request, response); return; }
    const [type, body] = request.url === "/bundle.js" ? ["text/javascript", script] : request.url === "/style.css" ? ["text/css", style] : ["text/html", html];
    response.setHeader("Content-Type", type);
    response.end(body);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  return {
    browser,
    origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    async close() {
      await browser.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
