import { classifyHost, hostname, type SiteConfig } from "@reslope/contracts/hosted-sites";
import { safeEqual } from "@/lib/crypto";
import { safeRelativePath } from "@/lib/storage/rules/paths";

export function publicPath(target: string) {
  const raw = target.split("?", 1)[0];
  if (!raw.startsWith("/") || /%2f|%5c|\\/i.test(raw)) return null;
  try {
    const path = decodeURIComponent(raw.slice(1));
    if (/^(?:api|mcp|oauth|sign-in|s|v|internal|\.well-known)(?:\/|$)/i.test(path) ||
        path.split("/").some(segment => segment.startsWith(".") || segment.toLowerCase() === "cname")) return null;
    return safeRelativePath(raw.endsWith("/") ? path + "index.html" : path);
  } catch {
    return null;
  }
}

interface Access {
  allowCertificate(host: string): Promise<boolean>;
  read(host: string, path: string): Promise<Response>;
}

export function internalSites(config: SiteConfig, internalToken: string, askToken: string, access: Access) {
  return async (request: Request) => {
    const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
    const { pathname, searchParams } = new URL(request.url);
    if (request.method !== "GET") return reply(405);
    try {
      if (pathname === "/internal/sites/tls-ask") {
        if (!askToken || !safeEqual(askToken, searchParams.get("token") ?? "")) return reply(403);
        const name = searchParams.get("domain") ?? "";
        const host = hostname(name);
        if (!host || name.includes(":") || classifyHost(config, host) !== "site") return reply(403);
        return reply(await access.allowCertificate(host) ? 200 : 403);
      }
      if (!internalToken || !safeEqual(internalToken, request.headers.get("X-Reslope-Internal") ?? "")) return reply(403);
      if (pathname !== "/internal/sites/public-read") return reply(404);
      const host = hostname(searchParams.get("host") ?? "");
      const path = publicPath(searchParams.get("path") ?? "");
      if (!host || !path || !["site", "share"].includes(classifyHost(config, host))) return reply(404);
      return await access.read(host, path);
    } catch {
      return reply(503);
    }
  };
}
