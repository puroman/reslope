// What a shared link shows on the share domain: a site by its rules, or any other page with the files next to it, exactly as they were uploaded.
import { requestPath, typeOf } from "./files";
import { digest } from "./html";
import { escapeHtml } from "./markup";
import { hashedName, SVG_POLICY } from "./policy";
import type { Page, Visit } from "./serve";

const HTML = "text/html; charset=utf-8", REVALIDATE = "public, max-age=0, no-cache";
/** Files that say something about the artifact and belong to no page of it. */
const PRIVATE = /^(?:reslope(?:\.site)?\.json|cname)$/i;

/** The page of the share domain itself. */
export const SHARE_FRONT = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shared with Reslope</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100svh;display:grid;place-content:center;justify-items:center;font:1.125rem/1.6 system-ui,sans-serif;text-align:center;padding:1.5rem;box-sizing:border-box}h1{font-size:1.5rem;margin:0}p{margin:.5rem 0 0}</style>
<h1>Pages shared with Reslope</h1><p>Each shared page has an address of its own here. <a href="https://reslope.dev/">What is Reslope?</a></p></html>`;

const STYLE = "dialog[data-reslope-bar]{all:initial;position:fixed;inset:auto 1rem 1rem auto;z-index:2147483647;display:flex;gap:.5rem;align-items:center;max-width:calc(100vw - 2rem);box-sizing:border-box;padding:.5rem .5rem .5rem 1rem;border-radius:999px;background:#1d1d1f;color:#fff;font:500 14px/1.4 system-ui,sans-serif;box-shadow:0 4px 24px rgb(0 0 0/.25)}dialog[data-reslope-bar]:not([open]){display:none}dialog[data-reslope-bar] a{all:unset;cursor:pointer;text-decoration:underline;text-underline-offset:.2em}dialog[data-reslope-bar] button{all:unset;cursor:pointer;padding:.25rem .625rem;border-radius:999px;background:#fff3}dialog[data-reslope-bar] :focus-visible{outline:2px solid #fff;outline-offset:2px}";
/** The one thing that the server adds to a shared page. It closes without a script, so no policy of a page stops it. */
export const shareBar = (app: string) => `<style>${STYLE}</style><dialog open data-reslope-bar aria-label="Reslope"><a href="${escapeHtml(app)}" rel="noopener">Comments are on Reslope</a><form method="dialog"><button aria-label="Close">&times;</button></form></dialog>`;
export const barHash = async () => `'sha256-${btoa(String.fromCharCode(...await digest(STYLE)))}'`;

export interface SharedFiles { files: ReadonlySet<string>; entry: string; /** The addresses that the operator lets artifacts connect to. None means that it sets no limit. */ connect: string[] }

/** An artifact without rules. It is as free as a page on any other website, and alone on its own host name. */
export async function serveFiles({ files, entry, connect }: SharedFiles, read: (path: string) => Promise<Uint8Array | null>, visit: Pick<Visit, "target" | "noindex" | "bar">): Promise<Page> {
  const open = "'self' https: http: data: blob: 'unsafe-inline' 'unsafe-eval'";
  const policy = [`default-src ${open}`, ...(connect.length ? [`connect-src 'self' ${connect.join(" ")}`] : ["connect-src 'self' https: wss: data: blob:"]), "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "worker-src 'none'"].join("; ");
  const headers = (type: string, cache: string): Record<string, string> => ({
    "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": cache, "Referrer-Policy": "no-referrer", "Content-Security-Policy": type === "image/svg+xml" ? SVG_POLICY : policy,
    ...(visit.noindex && { "X-Robots-Tag": "noindex, nofollow" }),
  });
  const missing = (): Page => ({ status: 404, headers: { ...headers(HTML, "no-store"), "X-Robots-Tag": "noindex" }, body: null, file: null });
  const to = (path: string): Page => ({ status: 302, headers: { Location: path.split("/").map(encodeURIComponent).join("/") + (/\?[^#]*/.exec(visit.target)?.[0] ?? ""), "Cache-Control": "no-store" }, body: null, file: null });
  const path = requestPath(visit.target);
  if (path === null) return missing();
  let file = path.slice(1);
  if (path === "/") {
    // A page below a folder finds the files next to it only at its own address.
    if (entry.includes("/")) return to("/" + entry);
    file = entry;
  } else if (path.endsWith("/")) file += "index.html";
  else if (!files.has(file) && files.has(file + "/index.html")) return to(path + "/");
  if (!files.has(file) || file.split("/").some(part => part.startsWith(".")) || PRIVATE.test(file)) return missing();
  const type = typeOf(file);
  if (type === HTML) {
    const body = await read(file);
    if (!body) return missing();
    const bar = visit.bar ? new TextEncoder().encode(shareBar(visit.bar)) : new Uint8Array(), page = new Uint8Array(body.length + bar.length);
    page.set(body); page.set(bar, body.length);
    return { status: 200, headers: headers(HTML, REVALIDATE), body: page, file: null };
  }
  const result: Page = { status: 200, headers: headers(type, hashedName(file) ? "public, max-age=31536000, immutable" : REVALIDATE), body: null, file };
  if (type === "application/octet-stream" || /xml;/.test(type)) { result.headers["Content-Type"] = "application/octet-stream"; result.headers["Content-Disposition"] = "attachment"; }
  return result;
}
