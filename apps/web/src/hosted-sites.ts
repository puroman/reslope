// Serves the host names of sites and of previews. This process knows no account: it asks the API which version a host name shows, at every request, and keeps what never changes.
import { classifyHost, hostname, type HostState, type RecordAnswer, type RecordQuery, type SiteConfig, type SiteManifest } from "@reslope/contracts/hosted-sites";
import { SHARE_FRONT, digest, pool, questionOf, requestPath, serveFiles, StoppedError, type InstalledPlugin, type Page, type SharedFiles, type Visit } from "@reslope/sites";
import type { IncomingHttpHeaders } from "node:http";
import { availableParallelism } from "node:os";

const CLEAR = { "Clear-Site-Data": "\"cache\", \"cookies\", \"storage\"" };
const unavailable = (status: number, extra = {}) => new Response(null, { status, headers: {
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'none'; worker-src 'none'", ...extra,
} });

const PREVIEW_COOKIE = "__Host-preview";
const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; worker-src 'none'" };

/** Keeps what was used last, up to a number of bytes. */
export function recent<T>(most: number) {
  const entries = new Map<string, { value: T; size: number }>();
  let held = 0;
  const drop = (key: string) => { held -= entries.get(key)?.size ?? 0; entries.delete(key); };
  return {
    get(key: string) {
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key: string, value: T, size: number) {
      drop(key);
      if (size > most / 8) return;
      entries.set(key, { value, size });
      held += size;
      for (const oldest of entries.keys()) {
        if (held <= most) break;
        drop(oldest);
      }
    },
  };
}
const MB = 1024 * 1024;
/** Pages are made in threads, because the files and records of one site must not stop the others. The build puts the code of a thread next to this file. */
const threads = pool(new URL(/\.ts\b/.test(import.meta.url) ? "../../../packages/sites/src/worker.ts" : "./site-worker.js", import.meta.url), { size: Math.min(4, Math.max(2, availableParallelism())) });
const tag = async (...parts: (string | Uint8Array)[]) => {
  const all = await Promise.all(parts.map(digest));
  return `"${Buffer.from(await digest(Buffer.concat(all))).toString("base64url").slice(0, 27)}"`;
};

/** The share domain itself. It holds nothing of anybody. */
const front = ({ url, method }: Visitor) => url.split("?", 1)[0] === "/" ? new Response(method === "HEAD" ? null : SHARE_FRONT, { headers: {
  "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; worker-src 'none'",
} }) : unavailable(404);

type Visitor = { method: string; url: string; headers: IncomingHttpHeaders; signal: AbortSignal };
/** The icon of this server, for a site that has none. */
export interface Icon { type: string; body: string | Uint8Array }
const ICON = "/favicon.ico";
type Live = Extract<HostState, { kind: "site" }>;

export function siteHandler(config: SiteConfig, token: string, internal: string, get: (url: URL, options: RequestInit) => Promise<Response> = fetch, ownIcon?: () => Promise<Icon | undefined>) {
  const base = URL.parse(internal);
  if (!token || !base || !["http:", "https:"].includes(base.protocol) || base.username || base.password) {
    throw new Error("Sites requires a private API address and RESLOPE_INTERNAL_TOKEN");
  }
  const ask = (path: string, query: Record<string, string>, signal: AbortSignal, headers = {}) => get(new URL(`/internal/sites/${path}?${new URLSearchParams(query)}`, base), {
    headers: { ...headers, "X-Reslope-Internal": token }, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(path === "file" || path === "media" ? 60_000 : 5000)]),
  });
  /** Nothing means that the site is gone, which is not the same as an API that does not answer. */
  const given = async (answer: Response) => {
    if (answer.ok) return answer;
    await answer.body?.cancel();
    if (answer.status === 404) return null;
    throw new Error(`The API answered ${answer.status}`);
  };
  const manifests = recent<SiteManifest & { shared?: SharedFiles }>(32 * MB), files = recent<Uint8Array>(64 * MB), pages = recent<{ page: Page; etag: string }>(64 * MB);
  /** What an address reads of its query, once it was made. And addresses whose page took too long, so the next visitors do not wait for it again. */
  const reads = recent<string[]>(4 * MB), stopped = new Map<string, number>(), making = new Map<string, Promise<Page | null>>();

  async function manifestOf({ host, site, version, share }: Live, signal: AbortSignal) {
    // A link can share an artifact that no rules describe, and a host name cannot.
    const key = `${site} ${version}${share ? " share" : ""}`, known = manifests.get(key);
    if (known) return known;
    const answer = await given(await ask("manifest", { host, version }, signal));
    if (!answer) return null;
    const text = await answer.text(), manifest = JSON.parse(text) as SiteManifest, found = { ...manifest, ...(manifest.plain && { shared: { ...manifest.plain, files: new Set(manifest.files) } }) };
    manifests.set(key, found, text.length * 3);
    return found;
  }
  async function fileOf({ host, site, version }: Live, path: string, signal: AbortSignal) {
    const key = `${site} ${version} ${path}`, known = files.get(key);
    if (known) return known;
    const answer = await given(await ask("file", { host, version, path }, signal));
    if (!answer) return null;
    const body = new Uint8Array(await answer.arrayBuffer());
    files.set(key, body, body.length + 200);
    return body;
  }
  async function recordsOf({ host, version }: Live, query: RecordQuery, signal: AbortSignal) {
    const answer = await given(await ask("records", { host, version, query: JSON.stringify(query) }, signal));
    return answer && await answer.json() as RecordAnswer;
  }
  /** The plugins that the rules name and the server allows. A change of one moves the generation of each site that uses it. */
  const plugins = recent<InstalledPlugin[]>(16 * MB);
  async function pluginsOf(names: string[], key: string, signal: AbortSignal) {
    const known = plugins.get(key);
    if (known) return known;
    const text = await (await given(await ask("plugins", { names: names.join(",") }, signal)))!.text(), found = JSON.parse(text) as InstalledPlugin[];
    if (key) plugins.set(key, found, text.length * 2);
    return found;
  }
  /** Makes a page once for everybody who asks for it meanwhile, so it does not end with the first of them. */
  async function made(state: Live, url: string, path: string, bar?: string): Promise<Page | null> {
    const { site, version, generation, host, canonical, staging, share, icon } = state, signal = AbortSignal.timeout(60_000);
    const own = await manifestOf(state, signal), file = (path: string) => fileOf(state, path, signal);
    if (!own) return null;
    if (own.shared) return serveFiles(own.shared, file, { target: url, noindex: staging, bar });
    const visit: Visit = { target: url, app: config.app, host: canonical ?? host, mirror: !!canonical && canonical !== host, noindex: staging, icon, ...(share && { share: true, bar }) };
    return threads.run(site, "page", { key: `${site} ${version}`, visit }, {
      file, manifest: async () => own, records: query => recordsOf(state, query as RecordQuery, signal), plugins: names => pluginsOf(names, `${site} ${version} ${generation}`, signal),
    }).catch(error => {
      if (error instanceof StoppedError) { if (stopped.size >= 1000) stopped.clear(); stopped.set(path, Date.now() + 60_000); }
      throw error;
    });
  }
  /** The icon that somebody set or that the version names, else the one of this server. */
  async function iconOf({ host, site, version, generation }: Live, signal: AbortSignal): Promise<Icon | undefined> {
    const key = `${site} ${version} ${generation} icon`, known = files.get(key);
    if (known) return { type: "image/png", body: known };
    const answer = await given(await ask("icon", { host, version }, signal));
    if (!answer) return ownIcon?.();
    const body = new Uint8Array(await answer.arrayBuffer());
    files.set(key, body, body.length + 200);
    return { type: "image/png", body };
  }
  async function sendIcon(icon: Icon | undefined, visitor: Visitor, extra: Record<string, string>) {
    if (!icon) return unavailable(404);
    const etag = await tag(icon.type, icon.body), same = visitor.headers["if-none-match"]?.split(",").some(one => one.trim().replace(/^W\//, "") === etag);
    return new Response(same || visitor.method === "HEAD" ? null : icon.body as BodyInit, { status: same ? 304 : 200, headers: {
      "Content-Type": icon.type, ETag: etag, "Cache-Control": "public, max-age=0, no-cache", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; worker-src 'none'", ...extra,
    } });
  }
  async function send(live: Live, page: Page, etag: string, visitor: Visitor) {
    const headers = new Headers({ ...page.headers, ETag: etag, ...(live.clear && CLEAR) });
    const asked = visitor.headers["if-none-match"];
    const path = page.file ?? page.media, same = page.status === 200 && asked?.split(",").some(one => one.trim().replace(/^W\//, "") === etag);
    // An object can have gone offline. That it did not change is an answer only while it is still shown.
    if (same && (!page.media || (await ask("media", { host: live.host, version: live.version, path: page.media }, visitor.signal, { Range: "bytes=0-0" })).ok)) return new Response(null, { status: 304, headers });
    if (path === undefined || path === null) return new Response(visitor.method === "HEAD" ? null : page.body as BodyInit, { status: page.status, headers });
    headers.set("Accept-Ranges", "bytes");
    if (page.headers["Content-Type"] === "image/svg+xml") {
      headers.set("Vary", "Sec-Fetch-Dest");
      if (["document", "iframe", "frame", "embed", "object"].includes(String(visitor.headers["sec-fetch-dest"]))) headers.set("Content-Disposition", "attachment");
    }
    // The generation is part of the key of an object, because it can go offline while the version stays.
    const key = page.media ? `${live.site} ${live.generation} media ${path}` : `${live.site} ${live.version} ${path}`, known = files.get(key), { range } = visitor.headers;
    const part = range && (!visitor.headers["if-range"] || visitor.headers["if-range"] === etag) ? { Range: range } : undefined;
    if (known && !part) return new Response(visitor.method === "HEAD" ? null : known as BodyInit, { headers });
    if (visitor.method === "HEAD" && !page.media) return new Response(null, { headers });
    const answer = await ask(page.media ? "media" : "file", { host: live.host, version: live.version, path }, visitor.signal, visitor.method === "HEAD" ? { Range: "bytes=0-0" } : part);
    if (answer.status === 416) return new Response(null, { status: 416, headers: { "Content-Range": answer.headers.get("Content-Range") ?? "bytes */*", "Cache-Control": "no-store" } });
    const found = await given(answer), length = Number(found?.headers.get("Content-Length"));
    if (!found) return unavailable(404);
    if (visitor.method === "HEAD") { await found.body?.cancel(); return new Response(null, { headers }); }
    if (found.status === 206) {
      headers.set("Content-Range", found.headers.get("Content-Range")!);
      return new Response(found.body, { status: 206, headers });
    }
    if (!length || length > 2 * MB) return new Response(found.body, { headers });
    const body = new Uint8Array(await found.arrayBuffer());
    files.set(key, body, body.length + 200);
    return new Response(body, { headers });
  }

  /** A preview of drafts. Nothing of it is kept here, and each part of it asks the API again. */
  async function draft(visitor: Visitor, host: string) {
    const { signal, url, method } = visitor, head = method === "HEAD";
    const read = (question: object, range?: string) => get(new URL("/internal/sites/preview-read", base!), {
      method: "POST", body: JSON.stringify({ host, ...question }), headers: { "Content-Type": "application/json", "X-Reslope-Internal": token, ...(range && { Range: range }) }, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    const ended = () => new Response(head ? null : "This preview has ended, or its link was used already. Ask for a new one.", { status: 404, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });
    const link = /^\/_preview\/([\w-]{20,100})$/.exec(url)?.[1];
    if (link) {
      // Programs that only look at a link must not use it up.
      if (head) return new Response(null, { status: 405, headers: { ...PRIVATE, Allow: "GET" } });
      const answer = await given(await read({ link }));
      if (!answer) return ended();
      const { session, expiresAt } = await answer.json() as { session: string; expiresAt: number };
      return new Response(null, { status: 303, headers: { ...PRIVATE, Location: "/", "Set-Cookie": `${PREVIEW_COOKIE}=${session}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.max(1, Math.floor((expiresAt - Date.now()) / 1000))}` } });
    }
    const session = visitor.headers.cookie?.split(/;\s*/).find(one => one.startsWith(PREVIEW_COOKIE + "="))?.slice(PREVIEW_COOKIE.length + 1);
    const answer = session && /^[\w-]{20,100}$/.test(session) ? await given(await read({ session, read: "manifest" })) : null;
    if (!answer) return ended();
    const text = await answer.text(), manifest = JSON.parse(text) as SiteManifest;
    const file = async (path: string) => { const found = await given(await read({ session, read: "file", path })); return found && new Uint8Array(await found.arrayBuffer()); };
    const records = async (query: RecordQuery) => { const found = await given(await read({ session, read: "records", query })); return found && await found.json() as RecordAnswer; };
    // The same version has the same manifest, so a thread reads the rules once for all pages of a preview.
    const key = Buffer.from(await digest(text)).toString("base64url"), page = await threads.run("preview " + host, "page", { key, visit: { target: url, app: config.app, host, noindex: true, preview: true, icon: manifest.icon } }, {
      file, manifest: async () => manifest, records: query => records(query as RecordQuery), plugins: names => pluginsOf(names, "", signal),
    }), headers = new Headers({ ...page.headers, ...PRIVATE, "Content-Security-Policy": page.headers["Content-Security-Policy"] ?? PRIVATE["Content-Security-Policy"] });
    if (requestPath(url) === ICON && (manifest.icon || page.status === 404)) {
      const found = await given(await read({ session, read: "icon" }));
      return sendIcon(found ? { type: "image/png", body: new Uint8Array(await found.arrayBuffer()) } : await ownIcon?.(), visitor, PRIVATE);
    }
    const path = page.file ?? page.media;
    if (path === undefined || path === null || head) return new Response(head ? null : page.body as BodyInit, { status: page.status, headers });
    const found = await read({ session, read: page.media ? "media" : "file", path }, visitor.headers.range);
    headers.set("Accept-Ranges", "bytes");
    for (const name of ["Content-Range", "Content-Length"]) if (found.headers.has(name)) headers.set(name, found.headers.get(name)!);
    if (found.status === 416) return new Response(null, { status: 416, headers });
    const body = await given(found);
    return body ? new Response(body.body, { status: body.status, headers }) : ended();
  }

  /** On Reslope Cloud each workspace has a quota, so the API hears every few seconds what was sent. */
  let counted = new Map<string, [requests: number, bytes: number]>(), telling: ReturnType<typeof setTimeout> | undefined;
  function count(host: string, requests: number, bytes: number) {
    const sum = counted.get(host) ?? [0, 0];
    counted.set(host, [sum[0] + requests, sum[1] + bytes]);
    telling ??= setTimeout(tell, 5000);
    (telling as { unref?(): void }).unref?.();
  }
  async function tell() {
    telling = undefined;
    const all = [...counted];
    counted = new Map();
    for (let start = 0; start < all.length; start += 500) {
      const part = all.slice(start, start + 500);
      const answer = await get(new URL("/internal/sites/traffic", base!), { method: "POST", headers: { "Content-Type": "application/json", "X-Reslope-Internal": token }, body: JSON.stringify(Object.fromEntries(part)), redirect: "error", signal: AbortSignal.timeout(5000) }).catch(() => null);
      // Kept for the next time. A flood of names that the API never hears of must not fill the memory.
      if (!answer?.ok && counted.size < 10_000) for (const [host, [requests, bytes]] of part) count(host, requests, bytes);
    }
  }
  function metered(host: string, answer: Response) {
    if (!config.cloud) return answer;
    count(host, 1, 0);
    if (!answer.body) return answer;
    const body = answer.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, out) { count(host, 0, chunk.byteLength); out.enqueue(chunk); } }));
    return new Response(body, { status: answer.status, headers: answer.headers });
  }

  const answer = async (visitor: Visitor): Promise<Response> => {
    const authority = visitor.headers.host ?? "", kind = classifyHost(config, authority);
    if (kind === "preview" && ["GET", "HEAD"].includes(visitor.method)) {
      return draft(visitor, hostname(authority)!).catch(error => {
        if (!visitor.signal.aborted) console.error("[sites] preview:", (error as Error).name);
        return unavailable(503);
      });
    }
    if (kind !== "site" && kind !== "share") return unavailable(404);
    if (visitor.method !== "GET" && visitor.method !== "HEAD") return unavailable(405, { Allow: "GET, HEAD" });
    const host = hostname(authority)!, { signal, url } = visitor;
    if (kind === "share" && (host === config.share || host === "www." + config.share)) return front(visitor);
    try {
      const answer = await given(await ask("state", { host }, signal));
      if (!answer) return unavailable(404);
      const state = await answer.json() as HostState;
      if (state.kind === "missing") return unavailable(404, state.clear ? CLEAR : {});
      if (state.kind === "limited") return new Response(visitor.method === "HEAD" ? null : "This site has used its traffic for this month.", { status: 429, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8", "Content-Security-Policy": "default-src 'none'; worker-src 'none'", "Retry-After": String(state.seconds) } });
      if (state.kind === "redirect") return new Response(null, { status: 301, headers: { Location: `https://${state.to}${url.startsWith("/") ? url : "/"}`, "Cache-Control": "no-store" } });
      const { share } = state, asked = new URLSearchParams(url.split("?", 2)[1] ?? "");
      // There are no comments here. A link to one of them leads to the reader.
      if (share?.app && share.comments && ["thread", "comments"].some(name => asked.has(name))) {
        const thread = asked.get("thread") ?? "";
        return new Response(null, { status: 302, headers: { Location: `${share.app}?comments=all${/^[\w-]{1,128}$/.test(thread) ? "&thread=" + thread : ""}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
      }
      const icon = async () => sendIcon(await iconOf(state, signal), visitor, { ...(state.staging && { "X-Robots-Tag": "noindex, nofollow" }), ...(state.clear && CLEAR) });
      if (state.icon && requestPath(url) === ICON) return await icon();
      const bar = share?.app && share.comments ? share.app + "?comments=all" : undefined;
      // The generation moves with every change that visitors can see, so an old page is never found again.
      const path = [state.site, state.generation, host, requestPath(url) ?? ""].join("\0"), read = reads.get(path), known = read && pages.get(path + "\0" + questionOf(url, read));
      if (known) return await send(state, known.page, known.etag, visitor);
      if ((stopped.get(path) ?? 0) > Date.now()) return unavailable(503, { "Retry-After": "60" });
      const whole = path + "\0" + url, make = () => made(state, url, path, bar), others = making.get(whole);
      let work = others;
      if (!work) { work = make().finally(() => making.delete(whole)); making.set(whole, work); }
      let page = await work;
      // What a plugin said is for the one who asked.
      if (others && page?.once) page = await make();
      if (!page) return unavailable(404);
      if (page.status === 404 && requestPath(url) === ICON) return await icon();
      if (page.status !== 200) return new Response(visitor.method === "HEAD" ? null : page.body as BodyInit, { status: page.status, headers: { ...page.headers, ...(state.clear && CLEAR) } });
      const etag = page.file || page.media ? await tag(page.media ?? state.version, page.file ?? "", JSON.stringify(page.headers)) : await tag(page.body!, JSON.stringify(page.headers));
      if (!page.once) {
        reads.set(path, page.reads ?? [], path.length + 200);
        pages.set(path + "\0" + questionOf(url, page.reads ?? []), { page, etag }, (page.body?.length ?? 0) + path.length + 1000);
      }
      return await send(state, page, etag, visitor);
    } catch (error) {
      if (!signal.aborted) console.error("[sites]", host, (error as Error).name, (error as Error).message.slice(0, 200));
      return unavailable(503);
    }
  };
  return Object.assign(async (visitor: Visitor) => metered(hostname(visitor.headers.host ?? "") ?? "", await answer(visitor)), {
    /** Whether a workspace of Reslope Cloud has this address, and whether it is open. */
    async workspace(host: string, signal: AbortSignal): Promise<{ open: boolean } | null> { return (await (await given(await ask("workspace", { host }, signal)))?.json()) ?? null; },
  });
}
