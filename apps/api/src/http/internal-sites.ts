// The private listener: what the web process and the web server in front ask about host names. It is never reachable from outside.
import type { SiteFile } from "@/lib/hosted-site-reader";
import { classifyHost, hostname, type HostState, type RecordAnswer, type RecordQuery, type SiteConfig, type SiteManifest } from "@reslope/contracts/hosted-sites";
import { safeEqual } from "@/lib/crypto";
import { recordQuery } from "@reslope/contracts/site-records";
import { safeRelativePath } from "@/lib/storage/rules/paths";

export interface SiteReader {
  allowCertificate(host: string): Promise<boolean>;
  state(host: string): Promise<HostState>;
  manifest(host: string, version: string): Promise<SiteManifest | null>;
  records(host: string, version: string, query: RecordQuery): Promise<RecordAnswer | null>;
  file(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null>;
  media(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null>;
}

export function internalSites(config: SiteConfig, internalToken: string, askToken: string, access: SiteReader) {
  return async (request: Request) => {
    const headers = { "Cache-Control": "no-store" }, reply = (status: number) => new Response(null, { status, headers });
    const { pathname, searchParams } = new URL(request.url);
    try {
      if (pathname === "/internal/sites/tls-ask") {
        if (request.method !== "GET") return reply(405);
        // The address holds the token, because the web server in front cannot send a header. It is never logged here.
        if (!askToken || !safeEqual(askToken, searchParams.get("token") ?? "")) return reply(403);
        const name = searchParams.get("domain") ?? "", host = hostname(name);
        if (!host || name.includes(":") || classifyHost(config, host) !== "site") return reply(403);
        return reply(await access.allowCertificate(host) ? 200 : 403);
      }
      if (!internalToken || !safeEqual(internalToken, request.headers.get("X-Reslope-Internal") ?? "")) return reply(403);
      if (request.method !== "GET") return reply(405);
      const host = hostname(searchParams.get("host") ?? "");
      if (!host || !["site", "share"].includes(classifyHost(config, host))) return reply(404);
      if (pathname === "/internal/sites/state") return Response.json(await access.state(host), { headers });
      const version = searchParams.get("version") ?? "";
      if (pathname === "/internal/sites/manifest") {
        const manifest = await access.manifest(host, version);
        return manifest ? Response.json(manifest, { headers }) : reply(404);
      }
      if (pathname === "/internal/sites/records") {
        const query = recordQuery.safeParse(JSON.parse(searchParams.get("query") ?? "null")), answer = query.success ? await access.records(host, version, query.data) : null;
        return answer ? Response.json(answer, { headers }) : reply(404);
      }
      if (!["/internal/sites/file", "/internal/sites/media"].includes(pathname)) return reply(404);
      let path: string;
      try { path = safeRelativePath(searchParams.get("path") ?? ""); } catch { return reply(404); }
      const file = await access[pathname.endsWith("/media") ? "media" : "file"](host, version, path, request.headers.get("Range"));
      if (!file) return reply(404);
      if (!file.bytes) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${file.total}` } });
      return new Response(file.bytes as BodyInit, { status: file.part ? 206 : 200, headers: {
        ...headers, "Content-Type": "application/octet-stream", "Content-Length": String(file.bytes.byteLength), ...(file.part && { "Content-Range": `bytes ${file.part.join("-")}/${file.total}` }),
      } });
    } catch (error) {
      // The name of the error alone: a message can hold the address with its token.
      console.error("[sites]", pathname, (error as Error).name);
      return reply(503);
    }
  };
}
