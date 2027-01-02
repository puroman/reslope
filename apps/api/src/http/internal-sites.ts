// The private listener: what the web process and the web server in front ask about host names. It is never reachable from outside.
import type { DraftContents } from "@/lib/application/hosted-sites/previews";
import type { SiteFile } from "@/lib/site-reading";
import { classifyHost, hostname, type HostState, type RecordAnswer, type RecordQuery, type SiteConfig, type SiteManifest } from "@reslope/contracts/hosted-sites";
import { safeEqual } from "@/lib/crypto";
import { recordQuery } from "@reslope/contracts/site-records";
import { safeRelativePath } from "@/lib/storage/rules/paths";
import { z } from "zod";

export interface SiteReader {
  allowCertificate(host: string): Promise<boolean>;
  state(host: string): Promise<HostState>;
  manifest(host: string, version: string): Promise<SiteManifest | null>;
  records(host: string, version: string, query: RecordQuery): Promise<RecordAnswer | null>;
  file(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null>;
  /** The plugins with these names that are switched on, in this order, without their secrets. */
  plugins(names: string[]): Promise<unknown[]>;
  media(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null>;
  icon(host: string, version: string): Promise<SiteFile | null>;
  /** Of Reslope Cloud: whose app a host name is, and what the web process sent to visitors. */
  workspace(host: string): Promise<{ open: boolean } | null>;
  count(traffic: Record<string, [requests: number, bytes: number]>): Promise<void>;
}

/** Drafts are behind their own door. It opens only with the link or the session of one preview, and only on its own host name. */
export interface PreviewReader {
  open(host: string, link: string): Promise<{ session: string; expiresAt: number } | null>;
  read(host: string, session: string): Promise<DraftContents | null>;
}
const key = z.string().regex(/^[A-Za-z0-9_-]{20,100}$/), draftQuestion = z.union([
  z.strictObject({ host: z.string().max(253), link: key }),
  z.strictObject({ host: z.string().max(253), session: key, read: z.literal("manifest") }),
  z.strictObject({ host: z.string().max(253), session: key, read: z.literal("icon") }),
  z.strictObject({ host: z.string().max(253), session: key, read: z.literal("records"), query: recordQuery }),
  z.strictObject({ host: z.string().max(253), session: key, read: z.enum(["file", "media"]), path: z.string().max(1024) }),
]);

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), traffic = z.record(z.string().max(253), z.tuple([count, count])).refine(hosts => Object.keys(hosts).length <= 1000);

export function internalSites(config: SiteConfig, internalToken: string, askToken: string, access: SiteReader, previews: PreviewReader) {
  return async (request: Request) => {
    const headers = { "Cache-Control": "no-store" }, reply = (status: number) => new Response(null, { status, headers });
    const { pathname, searchParams } = new URL(request.url);
    const send = (file: SiteFile | null) => {
      if (!file) return reply(404);
      if (!file.bytes) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${file.total}` } });
      return new Response(file.bytes as BodyInit, { status: file.part ? 206 : 200, headers: {
        ...headers, "Content-Type": "application/octet-stream", "Content-Length": String(file.bytes.byteLength), ...(file.part && { "Content-Range": `bytes ${file.part.join("-")}/${file.total}` }),
      } });
    };
    const json = (value: unknown) => value ? Response.json(value, { headers }) : reply(404);
    const pathOf = (value: string) => { try { return safeRelativePath(value); } catch { return null; } };
    async function draft() {
      const question = draftQuestion.safeParse(await request.json().catch(() => null));
      if (!question.success) return reply(400);
      const { data } = question, host = hostname(data.host);
      if (!host || classifyHost(config, host) !== "preview") return reply(404);
      if ("link" in data) return json(await previews.open(host, data.link));
      const drafts = await previews.read(host, data.session);
      if (!drafts) return reply(404);
      if (data.read === "manifest") return json(await drafts.manifest());
      if (data.read === "icon") return send(await drafts.icon());
      if (data.read === "records") return json(await drafts.records(data.query));
      const path = pathOf(data.path);
      return path ? send(await drafts[data.read](path, request.headers.get("Range"))) : reply(404);
    }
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
      if (pathname === "/internal/sites/preview-read") return request.method === "POST" ? await draft() : reply(405);
      if (pathname === "/internal/sites/traffic") {
        if (request.method !== "POST") return reply(405);
        const told = traffic.safeParse(await request.json().catch(() => null));
        if (!told.success) return reply(400);
        await access.count(told.data as Record<string, [number, number]>);
        return reply(204);
      }
      if (request.method !== "GET") return reply(405);
      if (pathname === "/internal/sites/workspace") return json(await access.workspace(hostname(searchParams.get("host") ?? "") ?? ""));
      if (pathname === "/internal/sites/plugins") return Response.json(await access.plugins((searchParams.get("names") ?? "").split(",").slice(0, 10)), { headers });
      const host = hostname(searchParams.get("host") ?? "");
      if (!host || !["site", "share"].includes(classifyHost(config, host))) return reply(404);
      if (pathname === "/internal/sites/state") return Response.json(await access.state(host), { headers });
      const version = searchParams.get("version") ?? "";
      if (pathname === "/internal/sites/manifest") {
        return json(await access.manifest(host, version));
      }
      if (pathname === "/internal/sites/records") {
        const query = recordQuery.safeParse(JSON.parse(searchParams.get("query") ?? "null"));
        return json(query.success ? await access.records(host, version, query.data) : null);
      }
      if (pathname === "/internal/sites/icon") return send(await access.icon(host, version));
      if (!["/internal/sites/file", "/internal/sites/media"].includes(pathname)) return reply(404);
      const path = pathOf(searchParams.get("path") ?? "");
      return path ? send(await access[pathname.endsWith("/media") ? "media" : "file"](host, version, path, request.headers.get("Range"))) : reply(404);
    } catch (error) {
      // The name of the error alone: a message can hold the address with its token.
      console.error("[sites]", pathname, (error as Error).name);
      return reply(503);
    }
  };
}
