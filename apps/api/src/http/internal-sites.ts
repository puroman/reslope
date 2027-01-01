// The private listener: what the web process and the web server in front ask about host names. It is never reachable from outside.
import { classifyHost, hostname, type HostState, type SiteConfig } from "@reslope/contracts/hosted-sites";
import { safeEqual } from "@/lib/crypto";
import { safeRelativePath } from "@/lib/storage/rules/paths";

export interface SiteReader {
  allowCertificate(host: string): Promise<boolean>;
  state(host: string): Promise<HostState>;
  file(host: string, version: string, path: string): Promise<{ bytes: Uint8Array } | null>;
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
      if (pathname !== "/internal/sites/file") return reply(404);
      let path: string;
      try { path = safeRelativePath(searchParams.get("path") ?? ""); } catch { return reply(404); }
      const file = await access.file(host, searchParams.get("version") ?? "", path);
      return file ? new Response(file.bytes as BodyInit, { headers: { ...headers, "Content-Type": "application/octet-stream" } }) : reply(404);
    } catch (error) {
      // The name of the error alone: a message can hold the address with its token.
      console.error("[sites]", pathname, (error as Error).name);
      return reply(503);
    }
  };
}
