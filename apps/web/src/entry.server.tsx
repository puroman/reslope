import type { PublicInstance } from "@reslope/contracts/instance";
import { iconCache } from "./instance-icons";
import { recent, siteHandler } from "./hosted-sites";
import { classifyHost, hostGate, hostname as hostnameOf, siteConfig } from "@reslope/contracts/hosted-sites";
import { agentRecovery, AGENT_HELP_HEADER } from "@reslope/contracts/agent-recovery";
import type { IncomingHttpHeaders } from "node:http";
import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { ARTIFACT_READER_HEADERS, CLIENT_ADDRESS_HEADERS, createArtifactClient, SHARE_READER_HEADERS } from "@reslope/client";
import { renderToString } from "react-dom/server";
import { createStaticHandler, createStaticRouter, matchRoutes, StaticRouterProvider } from "react-router";
import { launchReader } from "./launch-reader";
import { launchAddress, launchManifest } from "./launch";
import { launchWorker } from "./launch-offline";
import { readWebApiBaseUrl, readWebPublicBase } from "./config";
import { DocumentContext, type DocumentState } from "./document";
import { localeCookies, localeFor } from "./i18n";
import { guardWritesScript } from "@reslope/ui/guard-writes";
import { createPageLoader } from "./page-loader";
import { READER_NAVIGATION_HEADER, SHELL_MEDIA_TYPE, type ShellPage } from "./presentation";
import { routes } from "./routes";
import { metadataResponse } from "./metadata-response";
import { isCardImagePath, relayCardImage } from "./card-image-proxy";

const assetPrefix = "/_web/";
const clientDir = new URL("../client/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", clientDir), "utf8")) as Record<string, {
  file: string;
  css?: string[];
  assets?: string[];
}>;
const entry = manifest["src/entry.client.tsx"];
const offlineReader = readFileSync(new URL("launch-unlock.js", clientDir), "utf8");
const assetTypes: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
};
const assets = new Map(Object.values(manifest).flatMap(({ file, css, assets }) =>
  [file, ...(css ?? []), ...(assets ?? [])].map(path => [assetPrefix + path, path]),
));

type WebOptions = {
  apiBaseUrl?: string;
  /** Reaches the API without a connection when both run in one process. */
  fetch?: typeof fetch;
  basePath?: string;
  publicUrl?: string;
  /** The address of a workspace on Reslope Cloud that this handler is for. */
  workspace?: string;
};

function requestCookies(request: Pick<Request, "headers">) {
  return new Map((request.headers.get("cookie") ?? "").split(";").map(part => {
    const [key, value] = part.trim().split("=", 2);
    return [key, value];
  }));
}

function requestLocale(request: Request) {
  const cookies = requestCookies(request);
  const browserLanguages = (request.headers.get("accept-language") ?? "").split(",");
  const secure = request.headers.get("x-forwarded-proto") === "https", names = localeCookies(secure), old = localeCookies(false);
  return localeFor(cookies.get(names.url)) ?? localeFor(cookies.get(names.locale)) ?? localeFor(cookies.get(old.url)) ?? localeFor(cookies.get(old.locale))
    ?? browserLanguages.map(part => localeFor(part.split(";")[0])).find(Boolean) ?? "en";
}

/** Moves the language someone chose to the protected names and removes the old ones. Nothing else is taken over from an unprotected cookie. */
function migrateLocale(request: Request) {
  const cookies = requestCookies(request), names = localeCookies(true), old = localeCookies(false);
  return (["locale", "url"] as const).flatMap(key => {
    if (!cookies.has(old[key])) return [];
    const value = localeFor(cookies.get(old[key])), gone = `${old[key]}=; Path=/; Max-Age=0; SameSite=Lax; Secure`;
    return value && !cookies.has(names[key]) ? [`${names[key]}=${value}; Path=/; SameSite=Lax; Secure${key === "locale" ? "; Max-Age=31536000" : ""}`, gone] : [gone];
  });
}

const defaultHeaders = {
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
};

function assetHeaders(file: string) {
  return {
    ...defaultHeaders,
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Type": assetTypes[extname(file)] ?? "application/octet-stream",
  };
}

export function staticAssetRoutes(basePath = process.env.RESLOPE_BASE_PATH ?? "") {
  return Object.fromEntries(Array.from(assets, ([path, file]) => [
    basePath + path,
    { GET: new Response(readFileSync(new URL(file, clientDir)), { headers: assetHeaders(file) }) },
  ]));
}

type WebRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  encrypted: boolean;
  signal: AbortSignal;
};

export function createWebHandler({
  apiBaseUrl,
  fetch: apiFetch,
  basePath = process.env.RESLOPE_BASE_PATH ?? "",
  publicUrl = process.env.RESLOPE_PUBLIC_URL,
  workspace,
}: WebOptions = {}) {
  const sites = siteConfig(process.env);
  const serveSite = sites && siteHandler(sites, process.env.RESLOPE_INTERNAL_TOKEN ?? "",
    process.env.RESLOPE_INTERNAL_URL || "http://api:4302", undefined, async () => metadataResponse("/favicon.ico", {
      basePath, base: "", indexingEnabled: true, clientDir, requestHeaders: {}, readBrand, icon,
    }));
  const ownOptions = { apiBaseUrl, fetch: apiFetch, basePath };
  /** One handler for each workspace, made when somebody first comes. Each has its own public address. */
  const workspaces = recent<ReturnType<typeof createWebHandler>>(500);
  async function atWorkspace(host: string, request: WebRequest): Promise<Response> {
    const refused = (status: number, text: string) => new Response(request.method === "HEAD" ? null : text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
    let found;
    try { found = await serveSite!.workspace(host, request.signal); } catch { return refused(503, "Try again in a moment."); }
    if (!found) return refused(404, "There is no workspace at this address.");
    if (!found.open) return refused(403, "This workspace is suspended.");
    let serve = workspaces.get(host);
    if (!serve) workspaces.set(host, serve = createWebHandler({ ...ownOptions, publicUrl: `https://${host}${basePath}`, workspace: host }), 1);
    return serve(request);
  }
  if (sites) {
    const send = apiFetch ?? fetch;
    apiFetch = (input, options) => {
      const headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set("Host", workspace ?? sites.app);
      return send(input, { ...options, headers, redirect: "manual" });
    };
  }
  const apiBaseUrlValue = readWebApiBaseUrl(apiBaseUrl);
  const apiClient = createArtifactClient({ baseUrl: apiBaseUrlValue, fetch: apiFetch });
  // Keep only public appearance for shortcuts and for errors during an API outage.
  const icon = iconCache();
  let lastBrand: PublicInstance | undefined;
  function remember({ displayName, color, theme, mark }: PublicInstance) {
    return lastBrand = { displayName, color, theme, mark };
  }
  let reading: Promise<PublicInstance | undefined> | undefined;
  /** Requests at the same time share one question. Once the look is known, a slow API holds nothing up. */
  function readBrand() {
    reading ??= apiClient.instance(AbortSignal.timeout(5000)).then(remember).catch(() => lastBrand).finally(() => { reading = undefined; });
    return lastBrand ? Promise.race([reading, setTimeout(300).then(() => lastBrand)]) : reading;
  }
  const indexingEnabled = process.env.RESLOPE_INDEXING?.trim().toLowerCase() !== "off";
  const configuredHsts = process.env.RESLOPE_HSTS?.trim();
  const hsts = configuredHsts?.toLowerCase() === "off" ? null : configuredHsts || "max-age=31536000";
  const publicBase = readWebPublicBase(basePath, publicUrl);
  function isSecure(request: WebRequest) {
    const forwarded = request.headers["x-forwarded-proto"];
    return request.encrypted ||
      (typeof forwarded === "string" && forwarded.split(",", 1)[0].trim() === "https");
  }
  function publicOrigin(request: WebRequest) {
    if (publicBase) return publicBase.origin;
    const host = request.headers.host ?? "";
    const authority = /^(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::\d{1,5})?$/.test(host) ? host : "localhost";
    return `${isSecure(request) ? "https" : "http"}://${authority}`;
  }
  const hostname = (value: string) => value.trim().toLowerCase().replace(/:\d+$/, "");
  const retiredHosts = new Set((process.env.RESLOPE_REDIRECT_HOSTS ?? "").split(",").map(hostname).filter(Boolean));
  const basename = basePath || "/";
  const readLaunch = launchReader(apiClient, apiBaseUrlValue, apiFetch);
  const handler = createStaticHandler(routes(createPageLoader({ readLaunch, apiClient, basePath, publicBase, requestLocale })), { basename });

  return async function serve(request: WebRequest) {
    if (sites && !workspace) {
      const early = hostGate(sites, request.headers.host ?? "", request.url, request.method);
      if (early) return early.status === 404 && serveSite ? serveSite(request) : early;
      if (classifyHost(sites, request.headers.host ?? "") === "workspace") return atWorkspace(hostnameOf(request.headers.host ?? "")!, request);
    }
    const head = request.method === "HEAD";
    const responseHeaders = new Headers(defaultHeaders);
    const origin = publicOrigin(request);
    function send(status: number, type: string, body: string | Buffer) {
      if (status >= 400) {
        const help = agentRecovery(origin + basePath, status);
        responseHeaders.set(AGENT_HELP_HEADER, help);
        if (type.startsWith("text/plain")) body = body + "\n\n" + help;
      }
      responseHeaders.set("Content-Type", type);
      responseHeaders.set("Content-Length", String(Buffer.byteLength(body)));
      return new Response(head ? null : body as BodyInit, { status, headers: responseHeaders });
    }

    try {
      if (request.method !== "GET" && !head) {
        responseHeaders.set("Allow", "GET, HEAD");
        return send(405, "text/plain; charset=utf-8", "Method not allowed");
      }

      const secure = isSecure(request);
      const url = new URL(request.url.startsWith("/") ? origin + request.url : origin);
      const path = url.pathname;
      if (path === "/healthz") return send(200, "application/json", '{"status":"ok"}');
      if (basePath && path !== basePath && !path.startsWith(basePath + "/")) {
        return send(404, "text/plain; charset=utf-8", "Page not found");
      }

      const localPath = path.slice(basePath.length);
      if (isCardImagePath(localPath)) {
        return await relayCardImage(apiBaseUrlValue, localPath, request, responseHeaders, secure, origin + basePath, apiFetch);
      }
      if (localPath === assetPrefix + "THIRD-PARTY.txt") {
        const body = await readFile(new URL("THIRD-PARTY.txt", clientDir));
        return send(200, "text/plain; charset=utf-8", body);
      }
      if (localPath.startsWith(assetPrefix)) {
        const file = assets.get(localPath);
        if (!file) return send(404, "text/plain; charset=utf-8", "Asset not found");
        const body = await readFile(new URL(file, clientDir));
        return new Response(head ? null : body, { headers: { ...assetHeaders(file), "Content-Length": String(body.length) } });
      }
      const incomingHost = hostname(request.headers.host ?? "");
      if (hsts && secure) responseHeaders.set("Strict-Transport-Security", hsts);
      if (localPath.startsWith("/launch/")) {
        responseHeaders.set("X-Robots-Tag", "noindex, nofollow");
        // A shortcut belongs to the original installation, even if this host has been retired.
        if (publicBase && incomingHost !== publicBase.hostname && retiredHosts.has(incomingHost)) {
          return send(404, "text/plain", "Page not found");
        }
        // Interactive OIDC appends this flag. Restore only a valid launch URL before hydration.
        if (url.searchParams.get("welcome") === "0") {
          const resume = new URL(url);
          resume.searchParams.delete("welcome");
          if (launchAddress(resume, basePath)) {
            responseHeaders.set("Location", resume.pathname + resume.search);
            return new Response(null, { status: 303, headers: responseHeaders });
          }
        }
        if (localPath === "/launch/offline.js") return send(200, "text/javascript; charset=utf-8", launchWorker(offlineReader, await readBrand()));
        const suffix = "/manifest.webmanifest";
        if (localPath.endsWith(suffix)) {
          url.pathname = path.slice(0, -suffix.length);
          const launch = launchAddress(url, basePath);
          if (!launch) return send(404, "text/plain", "Page not found");
          return send(200, "application/manifest+json", JSON.stringify(launchManifest(launch.target, launch.icon, basePath, (await readBrand())?.displayName)));
        }
      }
      if (publicBase && incomingHost !== publicBase.hostname && retiredHosts.has(incomingHost) &&
          localPath !== "/favicon.ico" && !/^\/(api|vendor)(\/|$)/.test(localPath)) {
        const target = new URL(publicBase);
        target.pathname = path;
        target.search = url.search;
        responseHeaders.set("Location", target.href);
        return new Response(null, { status: 308, headers: responseHeaders });
      }

      const metadata = await metadataResponse(localPath, {
        basePath, base: origin + basePath,
        indexingEnabled, clientDir, requestHeaders: request.headers,
        readBrand, icon,
      });
      if (metadata) {
        for (const [name, value] of Object.entries(metadata.headers)) responseHeaders.set(name, value);
        if (!indexingEnabled && localPath !== "/favicon.ico") responseHeaders.set("X-Robots-Tag", "noindex, nofollow");
        if (metadata.status === 304) return new Response(null, { status: 304, headers: responseHeaders });
        return send(metadata.status, metadata.type, metadata.body);
      }

      const routeId = matchRoutes(handler.dataRoutes, path, basename)?.at(-1)?.route.id;
      const approvalPage = routeId === "authorize" || routeId === "activate";
      // Nothing may frame the app: a site on a sibling host could otherwise lay its own page over a signed-in one.
      responseHeaders.set("X-Frame-Options", "DENY");
      responseHeaders.set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
      if (approvalPage) responseHeaders.set("Referrer-Policy", "same-origin");
      const noIndex = !indexingEnabled || routeId === "launch" || approvalPage || routeId === "account" || routeId === "inbox" || routeId === "notification-target" || routeId === "artifact" || routeId === "share" || routeId === "collection";
      const robots = noIndex ? "noindex, nofollow" : undefined;
      if (robots) responseHeaders.set("X-Robots-Tag", robots);

      const { signal } = request;
      const headers = new Headers();
      const routeData = request.headers.accept === SHELL_MEDIA_TYPE;
      const artifactOpening = !head && (routeId === "artifact" && !routeData ||
        (routeId === "artifact" || routeId === "launch") && routeData && request.headers[READER_NAVIGATION_HEADER] === "1");
      const contextHeaders = artifactOpening ? ARTIFACT_READER_HEADERS :
        routeId === "share" ? SHARE_READER_HEADERS : routeId === "authorize" ? CLIENT_ADDRESS_HEADERS : [];
      const forwardedHeaders = ["accept-language", "cookie", ...contextHeaders];
      for (const name of forwardedHeaders) {
        const header = request.headers[name];
        if (typeof header === "string") headers.set(name, header);
      }
      headers.set("x-forwarded-proto", secure ? "https" : "http");
      if (artifactOpening) headers.set(READER_NAVIGATION_HEADER, "1");
      if (routeId === "share" && (head || routeData)) headers.set("sec-purpose", "prefetch");
      const pageRequest = new Request(url, { headers, signal });
      if (secure) for (const line of migrateLocale(pageRequest)) responseHeaders.append("Set-Cookie", line);
      const context = await handler.query(pageRequest);
      responseHeaders.set("Vary", "Accept, Accept-Language, Cookie");
      if (context instanceof Response) {
        for (const [name, value] of context.headers) responseHeaders.set(name, value);
        return new Response(head ? null : context.body, { status: context.status, headers: responseHeaders });
      }

      const pageId = context.matches[0].route.id;
      const cookie = context.loaderHeaders[pageId]?.get("set-cookie");
      if (cookie) responseHeaders.append("Set-Cookie", cookie);
      const page = context.loaderData[pageId] as ShellPage;
      if (routeId === "artifact") page.appConnected = requestCookies({ headers }).get("reslope_app") === "1";
      if (page.instance) remember(page.instance);
      else if (page.page === "launch" || routeId === "not-found") page.instance = await readBrand();
      // The API has just failed to answer this page, so do not wait for it again.
      else if (page.page === "unavailable" || "instance" in page) page.instance = lastBrand;
      else {
        page.instance = await apiClient.instance(AbortSignal.any([signal, AbortSignal.timeout(5000)])).catch(() => lastBrand);
        if (page.instance) remember(page.instance);
      }
      responseHeaders.set("Content-Language", page.locale);
      if (page.page === "share") {
        if (page.share.kind === "passcode") responseHeaders.set("Referrer-Policy", "same-origin");
      }
      if (context.statusCode >= 400) page.errorStatus = context.statusCode;
      page.robots = robots ?? (context.statusCode >= 400 || page.page === "administration" ? "noindex" : undefined);
      if (!robots && page.robots) responseHeaders.set("X-Robots-Tag", page.robots);
      if (routeData) {
        return send(context.statusCode, SHELL_MEDIA_TYPE, JSON.stringify(page));
      }

      // Without an answer the page asks for the token itself before its first write.
      const csrf = headers.has("cookie") ? await apiClient.csrfToken({ signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        credential: { cookie: headers.get("cookie")!, protocol: secure ? "https" : "http" } }).catch(() => undefined) : null;
      const router = createStaticRouter(handler.dataRoutes, context);
      const state: DocumentState = {
        basename,
        publicBase: origin + basePath,
        script: basePath + assetPrefix + entry.file,
        styles: (entry.css ?? []).map(file => basePath + assetPrefix + file),
        fonts: (entry.assets ?? []).filter(file => /\/InterVariable-[\w-]+\.woff2$/.test(file) && !file.includes("Italic"))
          .map(file => basePath + assetPrefix + file),
        hydration: { loaderData: context.loaderData },
        guard: guardWritesScript(basePath, csrf),
      };
      const markup = renderToString(
        <DocumentContext.Provider value={state}>
          <StaticRouterProvider router={router} context={context} hydrate={false} />
        </DocumentContext.Provider>,
      );
      return send(context.statusCode, "text/html; charset=utf-8", "<!doctype html>" + markup);
    } catch (error) {
      if (!request.signal.aborted) console.error("Unable to render the web page", error);
      return send(500, "text/plain; charset=utf-8", "Unable to render the web page");
    }
  };
}
