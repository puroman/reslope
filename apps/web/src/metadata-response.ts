import type { PublicInstance } from "@reslope/contracts/instance";
import { markedIcons, type iconCache } from "./instance-icons";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingHttpHeaders } from "node:http";
import { platformManifest, platformRobots, platformSitemap } from "@reslope/ui/platform-metadata";
import platformAssets from "./platform-assets.json" with { type: "json" };

const metadataCache = "public, max-age=0, must-revalidate";

function robotsText(indexingEnabled: boolean, base: string): string {
  const { rules, sitemap } = platformRobots(indexingEnabled, base);
  return [
    `User-Agent: ${rules.userAgent}`,
    ...[rules.allow].flat().map(path => `Allow: ${path}`),
    ...(rules.disallow ?? []).map(path => `Disallow: ${path}`),
    ...(sitemap ? ["", `Sitemap: ${sitemap}`] : []),
    "",
  ].join("\n");
}

function sitemapXml(indexingEnabled: boolean, base: string): string {
  const entries = platformSitemap(indexingEnabled, base).map(({ url, changeFrequency, priority }) => {
    const location = url.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    return `<url><loc>${location}</loc><changefreq>${changeFrequency}</changefreq><priority>${priority}</priority></url>`;
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries.join("") + "</urlset>\n";
}

function staticRange(value: string | undefined, length: number) {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(value ?? "") ?? [];
  if (!first && !last) return;
  const start = first ? Number(first) : Math.max(0, length - Number(last));
  const end = Math.min(last && first ? Number(last) : length - 1, length - 1);
  return start <= end ? { start, end } : "unsatisfiable";
}

type MetadataResponse = { status: number; type: string; body: string | Buffer; headers: Record<string, string> };

export async function metadataResponse(
  path: string,
  { basePath, base, indexingEnabled, clientDir, requestHeaders, readBrand, icon }: {
    basePath: string;
    base: string;
    indexingEnabled: boolean;
    clientDir: URL;
    requestHeaders: IncomingHttpHeaders;
    readBrand: () => Promise<PublicInstance | undefined>;
    icon: ReturnType<typeof iconCache>;
  },
): Promise<MetadataResponse | undefined> {
  let type: string;
  let body: string | Buffer;
  let cache = metadataCache;
  const marked = async () => markedIcons.has(path) ? icon(path, await readBrand()) : undefined;
  if (path === "/robots.txt") {
    type = "text/plain";
    body = robotsText(indexingEnabled, base);
  } else if (path === "/sitemap.xml") {
    type = "application/xml";
    body = sitemapXml(indexingEnabled, base);
  } else if (path === "/manifest.webmanifest") {
    type = "application/manifest+json";
    body = JSON.stringify(platformManifest(basePath, (await readBrand())?.displayName));
  } else if (/^\/launch\/icons\/(reslope|green|blue)-(192|512)\.png$/.test(path)) {
    type = "image/png";
    body = await marked() ?? await readFile(new URL(platformAssets.directory + path, clientDir));
  } else if (Object.hasOwn(platformAssets.files, path)) {
    type = platformAssets.files[path as keyof typeof platformAssets.files].type;
    body = await marked() ?? await readFile(new URL(platformAssets.directory + path, clientDir));
    if (path.startsWith("/brand/")) cache = "public, max-age=0";
  } else {
    return;
  }

  const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
  const headers: Record<string, string> = { "Cache-Control": cache, ETag: etag };
  if (Buffer.isBuffer(body)) headers["Accept-Ranges"] = "bytes";
  if (requestHeaders["if-none-match"]?.split(/,\s*/).some(tag => tag === "*" || tag.replace(/^W\//, "") === etag)) {
    return { status: 304, type, body: "", headers };
  }
  if (Buffer.isBuffer(body) && (!requestHeaders["if-range"] || requestHeaders["if-range"] === etag)) {
    const range = staticRange(requestHeaders.range, body.length);
    if (range === "unsatisfiable") {
      headers["Content-Range"] = `bytes */${body.length}`;
      return { status: 416, type, body: "", headers };
    }
    if (range) {
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${body.length}`;
      return { status: 206, type, body: body.subarray(range.start, range.end + 1), headers };
    }
  }
  return { status: 200, type, body, headers };
}
