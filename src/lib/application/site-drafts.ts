// Shows a preview of a site in the sandbox of the app. The page gets no origin of its own, so it reaches neither the reader's session nor any other page.
import { config } from "@/lib/config";
import { requestBase } from "@/lib/public-base";
import { relocateStyles } from "@/lib/site-rules";
import { PREVIEW_SANDBOX_CSP } from "@/lib/viewing/page";
import { draftPage, draftPreviews, READER } from "./hosted-sites/previews";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const CLOSED = `${PREVIEW_SANDBOX_CSP}; default-src 'none'; worker-src 'none'`;
const ended = () => new Response("This preview has ended, or its link was used already. Ask for a new one.", { status: 404, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8", "Content-Security-Policy": CLOSED } });
const key = /^[\w-]{20,100}$/;

/** Uses the link up and moves to an address that works for this preview alone. */
export async function openDraft(request: Request, link: string): Promise<Response> {
  // Programs that only look at a link must not use it up.
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...PRIVATE, Allow: "GET" } });
  const opened = config.hostedSites && key.test(link) ? await draftPreviews.open(null, link) : null;
  return opened ? new Response(null, { status: 303, headers: { ...PRIVATE, Location: `${requestBase(request)}${READER}/${opened.session}/` } }) : ended();
}

export async function readDraft(request: Request, session: string): Promise<Response> {
  const drafts = config.hostedSites && key.test(session) ? await draftPreviews.read(null, session) : null;
  if (!drafts) return ended();
  const url = new URL(request.url), root = `${requestBase(request)}${READER}/${session}`, base = new URL(root).pathname;
  const page = await draftPage(drafts, url.pathname.slice(url.pathname.indexOf(READER) + READER.length + session.length + 1) + url.search, base);
  // "self" would be the whole app. The page reaches its own part of it.
  const policy = (page.headers["Content-Security-Policy"] ?? CLOSED).split("; ").map(line => line.startsWith("frame-ancestors") ? "frame-ancestors 'self'" : line.replaceAll("'self'", root + "/"));
  const headers = new Headers({ ...page.headers, ...PRIVATE, "Access-Control-Allow-Origin": "*", "Content-Security-Policy": policy.some(line => line.startsWith("sandbox")) ? policy.join("; ") : `${PREVIEW_SANDBOX_CSP}; ${policy.join("; ")}` });
  const path = page.file ?? page.media;
  if (path === undefined || path === null) return new Response(page.body as BodyInit, { status: page.status, headers });
  const css = headers.get("Content-Type")?.startsWith("text/css"), file = await drafts[page.media ? "media" : "file"](path, css ? null : request.headers.get("range"));
  if (!file) return ended();
  if (!file.bytes) { headers.set("Content-Range", `bytes */${file.total}`); return new Response(null, { status: 416, headers }); }
  if (file.part) headers.set("Content-Range", `bytes ${file.part.join("-")}/${file.total}`);
  return new Response((css ? relocateStyles(new TextDecoder().decode(file.bytes), base) : file.bytes) as BodyInit, { status: file.part ? 206 : 200, headers });
}
