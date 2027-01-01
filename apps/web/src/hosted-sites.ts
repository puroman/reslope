import { classifyHost, hostname, type HostState, type SiteConfig } from "@reslope/contracts/hosted-sites";
import { publicPath, sites, typeOf } from "@reslope/sites";
import type { IncomingHttpHeaders } from "node:http";

const CLEAR = { "Clear-Site-Data": "\"cache\", \"cookies\", \"storage\"" };
const unavailable = (status: number, extra = {}) => new Response(null, { status, headers: {
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'none'; worker-src 'none'", ...extra,
} });

export function siteHandler(config: SiteConfig, token: string, internal: string) {
  const base = URL.parse(internal);
  if (!token || !base || !["http:", "https:"].includes(base.protocol) || base.username || base.password) {
    throw new Error("Sites requires a private API address and RESLOPE_INTERNAL_TOKEN");
  }
  const ask = (path: string, query: Record<string, string>, signal: AbortSignal) => fetch(new URL(`/internal/sites/${path}?${new URLSearchParams(query)}`, base), {
    headers: { "X-Reslope-Internal": token }, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  return async (request: { method: string; url: string; headers: IncomingHttpHeaders; signal: AbortSignal }) => {
    const authority = request.headers.host ?? "", kind = classifyHost(config, authority);
    if (kind !== "site" && kind !== "share") return unavailable(404);
    if (request.method !== "GET" && request.method !== "HEAD") return unavailable(405, { Allow: "GET, HEAD" });
    const host = hostname(authority)!;
    try {
      const answer = await ask("state", { host }, request.signal);
      if (answer.status !== 200) {
        await answer.body?.cancel();
        return unavailable(answer.status === 404 ? 404 : 503);
      }
      const state = await answer.json() as HostState;
      if (state.kind === "missing") return unavailable(404, state.clear ? CLEAR : {});
      if (state.kind === "redirect") return new Response(null, { status: 301, headers: { Location: `https://${state.to}${request.url.startsWith("/") ? request.url : "/"}`, "Cache-Control": "no-store" } });
      const path = publicPath(request.url), source = path ? await ask("file", { host, version: state.version, path: "public/" + path }, request.signal) : null;
      if (!source || source.status !== 200) {
        await source?.body?.cancel();
        return unavailable(!source || source.status === 404 ? 404 : 503, state.clear ? CLEAR : {});
      }
      const result = await sites.render({
        version: state.version, generation: state.generation, path: request.url, noindex: state.staging,
        body: new Uint8Array(await source.arrayBuffer()), contentType: typeOf(path!),
      });
      // Build fresh headers. A renderer cannot set cookies or loosen isolation.
      const headers = new Headers({
        "Content-Type": result.contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=0, no-cache",
        "Referrer-Policy": kind === "share" ? "no-referrer" : "strict-origin-when-cross-origin",
        "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'none'; worker-src 'none'",
        ...(state.clear && CLEAR),
      });
      if (result.contentType === "image/svg+xml") {
        headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox; worker-src 'none'");
        headers.set("Vary", "Sec-Fetch-Dest");
        if (["document", "iframe", "frame", "embed", "object"].includes(String(request.headers["sec-fetch-dest"]))) {
          headers.set("Content-Disposition", "attachment");
        }
      } else if (result.contentType === "application/octet-stream") {
        headers.set("Content-Disposition", "attachment");
      }
      if (state.staging) headers.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(request.method === "HEAD" ? null : result.body as BodyInit, { headers });
    } catch {
      return unavailable(503);
    }
  };
}
