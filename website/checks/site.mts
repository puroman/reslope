/* Opens every page of `website/dist.site` as a site of Reslope serves it, after `bun website/site.mts`.
   It fails when the rules are wrong, a file has no address, or the policy of the site stops something on a page. */
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readRules, serve, type Visit } from "../../packages/sites/src/index.ts";
import { each, launch, report, startApps, wait } from "./browser.mts";

declare const Bun: { serve(options: { port: number; hostname: string; fetch(request: Request): Promise<Response> }): { url: URL; stop(force: boolean): Promise<void> } };
const folder = join(import.meta.dirname, "../dist.site"), files = globSync("**/*", { cwd: folder }).filter(path => statSync(join(folder, path)).isFile());
const read = readRules(readFileSync(join(folder, "reslope.site.json"), "utf8"), files), wrong: string[] = [];
if ("issues" in read) { for (const { field, message } of read.issues) console.error(`${field}: ${message}`); process.exit(1); }
const { rules } = read, article = { id: "one", slug: "hello", locale: null, translations: [], publishedAt: "2027-01-02T09:00:00.000Z", updatedAt: "2027-01-02T09:00:00.000Z", data: { title: "A first article", description: "What it is about.", body: "## A part\n\nText with `code` and [a link](/).\n\n```\nreslope publish\n```", author: "Reslope" } };
const source = { file: async (path: string) => existsSync(join(folder, path)) ? new Uint8Array(readFileSync(join(folder, path))) : null, records: async () => ({ items: [article], total: 1, media: {} }) };
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
  const url = new URL(request.url), { status, headers, body, file } = await serve(rules, source as never, { target: url.pathname + url.search, app: "app.example.org", host: "reslope.dev", noindex: false } satisfies Visit);
  return new Response((file ? await source.file(file) : body) as BodyInit | null, { status, headers });
} });

// Some browsers request the default icon only on the first visit.
if (!files.includes("public/favicon.ico")) wrong.push("Missing /favicon.ico");
for (const path of files.filter(path => path.startsWith("public/"))) {
  const address = path.slice(6), { status } = await fetch(new URL(address, server.url), { redirect: "manual" });
  // Folders have one address, without index.html at its end.
  if (!(status === 200 || status === 301 && address.endsWith("/index.html"))) wrong.push(`${address} answers ${status}`);
}
// Pages opens a page without .html too, so people may have saved that address.
for (const path of files.filter(path => path.startsWith("public/") && path.endsWith(".html") && !path.endsWith("/index.html"))) {
  const address = path.slice(6, -5), { status, headers } = await fetch(new URL(address, server.url), { redirect: "manual" });
  if (status !== 301 || !headers.get("location")?.endsWith(address + ".html")) wrong.push(`${address} answers ${status} instead of a redirect to ${address}.html`);
}
// Pages has no directory listing. Preserve the response at both addresses without a redirect.
for (const address of ["/app/", "/img/"]) {
  const { status } = await fetch(new URL(address, server.url), { redirect: "manual" });
  if (status !== 404) wrong.push(`${address} answers ${status} instead of 404`);
}
const browser = await launch(), pages = ["/blog", "/blog/hello", ...files.filter(path => /^public\/.*\.html$/.test(path)).map(path => path.slice(6))];
await each(pages, async address => {
  const page = await browser.newPage({ type: "window" }), say = (text: string) => { const line = `${address}: ${text.split("\n")[0].slice(0, 300)}`; if (!wrong.includes(line)) wrong.push(line); };
  page.on("console", message => { if (/Content Security Policy|CORS policy/.test(message.text())) say(message.text()); });
  page.on("pageerror", error => say(String((error as Error).message ?? error)));
  page.on("response", answer => { if (answer.status() >= 400) say(`${answer.url()} answers ${answer.status()}`); });
  await page.goto(new URL(address, server.url).href, { waitUntil: "load" });
  if (address === "/index.html") await startApps(page);
  await wait(500);
  if (process.env.CAPTURES) await page.screenshot({ path: join(process.env.CAPTURES, address.replaceAll("/", "_") + ".png") as `${string}.png` });
  await page.close();
});
await browser.close();
await server.stop(true);
report(`${pages.length} pages as a site`, wrong);
