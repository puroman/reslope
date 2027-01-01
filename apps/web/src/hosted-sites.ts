import { classifyHost, hostname, type SiteConfig } from "@reslope/contracts/hosted-sites";
import { sites } from "@reslope/sites";
import type { IncomingHttpHeaders } from "node:http";

const unavailable = (status: number) => new Response(null, { status, headers: {
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'none'; worker-src 'none'",
} });

export function siteHandler(config: SiteConfig, token: string, internal: string) {
  const endpoint = new URL("/internal/sites/public-read", internal);
  if (!token || !["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error("Sites requires a private API address and RESLOPE_INTERNAL_TOKEN");
  }
  return async (request: { method: string; url: string; headers: IncomingHttpHeaders; signal: AbortSignal }) => {
    const authority = request.headers.host ?? "";
    const kind = classifyHost(config, authority);
    if (kind !== "site" && kind !== "share") return unavailable(404);
    if (request.method !== "GET" && request.method !== "HEAD") return unavailable(405);
    const url = new URL(endpoint);
    url.searchParams.set("host", hostname(authority)!);
    url.searchParams.set("path", request.url);
    try {
      const source = await fetch(url, {
        headers: { "X-Reslope-Internal": token }, redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
      });
      if (source.status !== 200) {
        await source.body?.cancel();
        return unavailable(source.status === 404 ? 404 : 503);
      }
      const version = source.headers.get("x-reslope-version");
      const generation = source.headers.get("x-reslope-generation");
      if (!version || !generation) {
        await source.body?.cancel();
        return unavailable(503);
      }
      const noindex = source.headers.get("x-reslope-index") !== "on";
      const result = await sites.render({
        version, generation, path: request.url, noindex,
        body: new Uint8Array(await source.arrayBuffer()),
        contentType: source.headers.get("content-type") ?? "application/octet-stream",
      });
      // Build fresh headers. A renderer cannot set cookies or loosen isolation.
      const headers = new Headers({
        "Content-Type": result.contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=0, no-cache",
        "Referrer-Policy": kind === "share" ? "no-referrer" : "strict-origin-when-cross-origin",
        "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'none'; worker-src 'none'",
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
      if (noindex) headers.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(request.method === "HEAD" ? null : result.body as BodyInit, { headers });
    } catch {
      return unavailable(503);
    }
  };
}
