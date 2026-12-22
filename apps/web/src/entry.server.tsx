import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { agentRecovery, AGENT_HELP_HEADER } from "@reslope/contracts/agent-recovery";
import { marked } from "marked";
import { createHash, randomUUID } from "node:crypto";
import { parseSkillText } from "@reslope/contracts/skill-text";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { pipeline } from "node:stream/promises";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { ARTIFACT_READER_HEADERS, ArtifactApiError, CLIENT_ADDRESS_HEADERS, createArtifactClient, SHARE_READER_HEADERS, type BrowserRequestOptions } from "@reslope/client";
import { parseDirectoryPageSize, type ExplorePage, type FeedPage } from "@reslope/contracts/directory";
import { renderToString } from "react-dom/server";
import { createStaticHandler, createStaticRouter, data, matchRoutes, redirect, StaticRouterProvider } from "react-router";
import { readWebApiBaseUrl, readWebPublicBase } from "./config";
import { DocumentContext, type DocumentState } from "./document";
import { LOCALE_COOKIE, URL_LOCALE_COOKIE, localeFor } from "./i18n";
import { loginPath, mountedPath } from "./paths";
import { isAccountRoute, READER_NAVIGATION_HEADER, SHELL_MEDIA_TYPE, type Presentation, type ShellPage } from "./presentation";
import { adminRoutes } from "./admin-routes";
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
  basePath?: string;
  publicUrl?: string;
};

function requestCookies(request: Request) {
  return new Map((request.headers.get("cookie") ?? "").split(";").map(part => {
    const [key, value] = part.trim().split("=", 2);
    return [key, value];
  }));
}

function requestLocale(request: Request, queryLocale: ReturnType<typeof localeFor>) {
  const cookies = requestCookies(request);
  const browserLanguages = (request.headers.get("accept-language") ?? "").split(",");
  return queryLocale ?? localeFor(cookies.get(URL_LOCALE_COOKIE)) ?? localeFor(cookies.get(LOCALE_COOKIE))
    ?? browserLanguages.map(part => localeFor(part.split(";")[0])).find(Boolean) ?? "en";
}

function parseAnonymousQuery(params: URLSearchParams): Presentation["query"] & { folder: string; sharing: "all"; scope: "feed" | "pinned" | "owned" | "collab" | "public" } {
  const rawScope = params.get("scope") ?? params.get("tab");
  const scope = rawScope === "owned" || rawScope === "pinned" || rawScope === "collab" || rawScope === "public" ? rawScope : "feed";
  const rawKind = params.get("kind");
  const kind = rawKind === "single" || rawKind === "folder" || rawKind === "document" ? rawKind : "all";
  const n = Number(params.get("page") ?? 0);
  return { page: Number.isSafeInteger(n) ? Math.max(0, Math.min(n, 100000)) : 0, pageSize: parseDirectoryPageSize(params.get("pageSize")), q: (params.get("q") ?? "").trim().slice(0, 200), sort: params.get("sort") === "title" ? "title" : "updated", kind, tags: [], scope, folder: (params.get("folder") ?? "all").slice(0, 100), sharing: "all" };
}

function publicListing({ sites, total, query }: ExplorePage): Presentation {
  const items = sites.map(({ slug, title, kind, description, updatedAt, tags, thumbnailVersion, status }) =>
    ({ id: slug, title, kind, description, updatedAt, tags, thumbnailVersion, status, visibility: "public" as const }));
  return { items, total, query };
}

function accountListing({ sites, pinnedSites, total, query, viewer, folders, tagCounts, tagGroups, kindCounts, scopeCounts, sharingCounts, counts, permissions, cards }: FeedPage): Presentation {
  return {
    items: sites.map(({ slug, title, kind, description, pinned, visibility, updatedAt, tags, authorName, access, relationship, thumbnailVersion, dataUpdatedAt, status }) => {
      const permission = permissions[slug];
      const card = cards?.[slug];
      return { id: slug, title, kind, description, pinned, visibility, updatedAt, tags, authorName, access, relationship, thumbnailVersion, dataUpdatedAt, status,
        audience: card?.audience, versionCount: card?.versionCount, officialVersionId: card?.officialVersionId, officialVersionNumber: card?.officialVersionNumber,
        takenDownAt: card?.takenDownAt, participants: card?.participants.map(({ name, avatarUrl, role, tone }) => ({ name, avatarUrl, role, tone })),
        folderId: folders.assign[slug],
        permissions: permission && { canManageSharing: permission.canManageSharing, canEditContent: permission.canEditContent,
          canReadSource: permission.canReadSource, canDelete: permission.canDelete, canManageLifecycle: permission.canManageLifecycle } };
    }),
    total,
    query,
    pinnedSites: pinnedSites?.slice(0, 8).map(({ slug, title, kind, updatedAt, thumbnailVersion, status }) => ({ slug, title, kind, updatedAt, thumbnailVersion, status })),
    viewer: { identityDigest: createHash("sha256").update(viewer.userId).digest("hex"), name: viewer.displayName, guest: viewer.guest },
    folders: folders.folders.map(({ id, name }) => ({ id, name })),
    tagGroups: tagGroups?.map(({ name, label }) => ({ name, label })),
    tagCounts: tagCounts?.map(({ tag, count }) => ({ tag, count })),
    kindCounts: { single: kindCounts.single, folder: kindCounts.folder, document: kindCounts.document },
    scopeCounts: scopeCounts && { all: scopeCounts.all, owned: scopeCounts.owned, shared: scopeCounts.shared, pinned: scopeCounts.pinned },
    sharingCounts: sharingCounts && { all: sharingCounts.all, shared: sharingCounts.shared, private: sharingCounts.private },
    folderCounts: { all: counts.all, unfiled: counts.unfiled, byId: Object.fromEntries(folders.folders.map(({ id }) => [id, counts.byId[id] ?? 0])) },
  };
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
  basePath = process.env.RESLOPE_BASE_PATH ?? "",
  publicUrl = process.env.RESLOPE_PUBLIC_URL,
}: WebOptions = {}) {
  const apiBaseUrlValue = readWebApiBaseUrl(apiBaseUrl);
  const apiClient = createArtifactClient({ baseUrl: apiBaseUrlValue });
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
  const handler = createStaticHandler(routes(async (request, page, identifier, adminView, file) => {
    const url = new URL(request.url);
    const queryLocale = localeFor(url.searchParams.get("lang"));
    const locale = requestLocale(request, queryLocale);
    const headers = new Headers();
    if (queryLocale) {
      const secure = (publicBase ?? url).protocol === "https:" ? "; Secure" : "";
      headers.set("Set-Cookie", `${URL_LOCALE_COOKIE}=${queryLocale}; Path=/; SameSite=Lax${secure}`);
    }
    if (page === "not-found") return data<ShellPage>({ page, locale }, { status: 404, headers });

    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
      const cookie = request.headers.get("cookie");
      const protocol = request.headers.get("x-forwarded-proto") === "https" ? "https" : "http";
      const browser: BrowserRequestOptions = { signal, ...(cookie ? { credential: { cookie, protocol } } : {}) };
      if (page === "admin-console") {
        if (!adminView) throw new Error("Missing administration view");
        const account = await apiClient.browserAccount({ ...browser, operatorAuthorization: request.headers.get("authorization") })
          .catch(error => {
            if (error instanceof ArtifactApiError && (error.status === 401 || error.status === 403)) return null;
            throw error;
          });
        if (!account?.isAdmin) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        const instance = await apiClient.instance(signal);
        return data<ShellPage>({ page: "admin-console", view: adminView, tenantId: identifier, account, instance, locale }, { headers });
      }
      if (page === "notification-target") {
        const id = identifier ?? "";
        const notification = /^[A-Za-z0-9_-]{1,200}$/.test(id) ? await apiClient.notificationTarget(id, browser).catch(error => {
          if (error instanceof ArtifactApiError && [401, 403, 404].includes(error.status)) return null;
          throw error;
        }) : null;
        const account = notification ? await apiClient.browserAccount(browser) : null;
        const target = notification && account?.user ? { ...notification, notificationId: id, userId: account.user.id, oidcEnabled: account.oidcEnabled } : null;
        return data<ShellPage>({ page, locale, target }, { headers });
      }
      if (isAccountRoute(page) || page === "publish-from-page") {
        const base = (publicBase ?? new URL(protocol + "://" + url.host)).origin + basePath;
        const [account, instance] = await Promise.all([apiClient.browserAccount(browser), apiClient.instance(signal)]);
        if (page === "authorization" && !account.oidcEnabled && !account.user && !account.isAdmin) {
          return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        }
        return data<ShellPage>({ page, locale, account, instance, base }, { headers });
      }
      if (page === "agent-setup" || page === "agent-reference") {
        const origin = publicBase ?? new URL(protocol + "://" + url.host);
        const base = origin.origin + basePath;
        const canonicalUrl = base + (page === "agent-reference" ? "/for-agents/reference" : "/for-agents");
        const [account, instance, guide] = await Promise.all([
          apiClient.browserAccount(browser), apiClient.instance(signal).catch(() => undefined),
          page === "agent-setup"
            ? apiClient.supportsDynamicRegistration(signal).then(dcrEnabled => ({ page, base, dcrEnabled }))
            : apiClient.publishingGuide(origin, signal).then(async markdown => ({
                page, html: await marked.parse(parseSkillText(markdown).body),
              })),
        ]);
        return data<ShellPage>({ ...guide, locale, account, instance, canonicalUrl }, { headers });
      }
      if (page === "authorize") {
        const authorization = await apiClient.oauthAuthorization(url.searchParams, { ...browser, gatewayHeaders: request.headers });
        if (authorization.kind === "redirect") return redirect(authorization.location, { headers });
        if (authorization.kind === "login" && !authorization.guestSignInEnabled) {
          return redirect(loginPath(authorization.returnTo), { headers });
        }
        const instance = await apiClient.instance(signal).catch(() => undefined);
        return data<ShellPage>({ page, locale, instance, authorization }, { headers });
      }
      if (page === "activate" || page === "publish") {
        const [identity, instance] = await Promise.all([apiClient.browserIdentity(browser), apiClient.instance(signal).catch(() => undefined)]);
        if (page === "publish") {
          return data<ShellPage>({ page, locale, instance, signedIn: identity.user !== null, signInEnabled: identity.oidcEnabled }, { headers });
        }
        return data<ShellPage>({ page, locale, instance, identity, code: url.searchParams.get("code") ?? "" }, { headers });
      }
      if (page === "collection") {
        const instance = await apiClient.instance(signal).catch(() => undefined);
        return data<ShellPage>({ page, locale, instance, token: identifier ?? "" }, { headers });
      }
      if (page === "share") {
        const token = identifier ?? "";
        const version = url.searchParams.get("version") || undefined;
        const failure = url.searchParams.get("e");
        const unlockError = failure === "wrong" || failure === "empty" || failure === "slow" ? failure : undefined;
        const [result, instance] = await Promise.all([
          apiClient.share(token, { ...browser, version, discussion: true, readerHeaders: request.headers }).then(share => ({ share, status: 200 })).catch(error => {
            if (error instanceof ArtifactApiError && [403, 404, 410].includes(error.status)) {
              return { share: { kind: error.status === 403 ? "forbidden" : "gone" } as const, status: error.status };
            }
            throw error;
          }),
          apiClient.instance(signal).catch(() => undefined),
        ]);
        const canonicalUrl = result.share.kind === "gone" ? undefined
          : new URL(mountedPath(basename, `/v/${encodeURIComponent(token)}`), url).href;
        return data<ShellPage>({ page, locale, instance, canonicalUrl, share: result.share, token, version, unlockError,
          readerBinding: result.share.kind === "read" ? randomUUID() : undefined,
          errorStatus: result.share.kind === "read" ? undefined : result.share.kind === "gone" ? 410 : 403 },
          { headers, status: result.status });
      }
      if (page === "editor") {
        const slug = identifier ?? "";
        const editor = await apiClient.editor(slug, url.searchParams, { ...browser, previewOrigin: (publicBase ?? url).origin });
        if (editor.mode === "reader") return redirect("/s/" + encodeURIComponent(slug), { headers });
        const account = editor.mode === "denied" ? await apiClient.browserAccount(browser) : undefined;
        return data<ShellPage>({ page, locale, slug, editor, account, robots: "noindex, nofollow" },
          { status: editor.mode === "denied" ? 403 : 200, headers });
      }
      if (page === "artifact") {
        const slug = identifier;
        if (!slug) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        const version = url.searchParams.get("version") ?? undefined;
        const artifact = await apiClient.artifact(slug, {
          controls: "reader",
          ...browser,
          version,
          ...(request.headers.has(READER_NAVIGATION_HEADER) ? { readerHeaders: request.headers } : {}),
        }).catch(error => {
          if (error instanceof ArtifactApiError && (error.status === 403 || error.status === 404) &&
              (error.code === "main_passcode_required" || error.code === "reader_forbidden" ||
                error.code === "reader_preview_forbidden" || error.code === "reader_version_missing")) return error.code;
          throw error;
        });
        if (artifact === "reader_version_missing") {
          return data<ShellPage>({ page: "reader-version-missing", errorStatus: 404, locale, slug }, { headers });
        }
        if (artifact === "reader_forbidden" || artifact === "reader_preview_forbidden") {
          const bot = artifact === "reader_preview_forbidden";
          const identity = await apiClient.browserIdentity(bot ? { signal } : browser);
          return data<ShellPage>({ page: "reader-denied", errorStatus: 403, locale, identity }, { headers, status: bot ? 200 : 403 });
        }
        if (artifact === "main_passcode_required") {
          const identity = await apiClient.browserIdentity(browser);
          const failure = url.searchParams.get("e");
          const error = failure === "wrong" || failure === "empty" || failure === "slow" ? failure : undefined;
          return data<ShellPage>({ page: "main-passcode", errorStatus: 403, locale, slug, version, error, identity }, { headers });
        }
        const instance = await apiClient.instance(signal).catch(() => undefined);
        const previewFile = file ? canonicalPreviewPath(file, artifact.discussion?.packagePaths) : undefined;
        if (previewFile === null) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        const canonicalUrl = new URL(mountedPath(basename, `/s/${encodeURIComponent(slug)}`), url).href;
        return data<ShellPage>({ page, locale, instance, artifact, previewFile, canonicalUrl, readerBinding: randomUUID() }, { headers });
      }
      const directory = page === "explore"
        ? apiClient.explore(url.searchParams, signal).then(publicListing)
        : apiClient.feed(url.searchParams, { ...browser, controls: "cards" })
          .then(accountListing)
          .catch(error => {
            if (error instanceof ArtifactApiError && (error.status === 401 || error.status === 403)) return error.status;
            throw error;
          });
      const [instance, result] = await Promise.all([apiClient.instance(signal), directory]);
      if (result === 403) return data<ShellPage>({ page: "forbidden", locale, instance }, { status: 403, headers });
      const origin = publicBase ?? new URL(protocol + "://" + url.host);
      const base = origin.origin + basePath;
      const canonicalUrl = new URL(page === "home" ? basename : `${basePath}/explore`, origin).href;
      let presentation = result === 401 ? undefined : result;
      if (page === "home" && !instance.signInEnabled && result === 401) {
        const anonymous = await apiClient.anonymousFeed(browser);
        presentation = { items: [], total: 0, query: parseAnonymousQuery(url.searchParams), anonymous };
      }
      if (page === "home" && presentation?.viewer) {
        const publicCount = await apiClient.explore({}, signal).then(page => page.total).catch(() => undefined);
        presentation = { ...presentation, publicCount };
      }
      return data<ShellPage>({ page, locale, instance, base, canonicalUrl, presentation }, { headers });
    } catch (error) {
      if ((page === "artifact" || page === "editor") && error instanceof ArtifactApiError) {
        if (error.status === 404) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        if (error.status === 403) return data<ShellPage>({ page: "forbidden", locale }, { status: 403, headers });
        if (error.status === 410) return data<ShellPage>({ page: "gone", locale }, { status: 410, headers });
      }
      return data<ShellPage>({ page: "unavailable", locale }, { status: 502, headers });
    }
  }), { basename });

  return async function serve(request: WebRequest) {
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
        return await relayCardImage(apiBaseUrlValue, localPath, request, responseHeaders, secure, origin + basePath);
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
      if (publicBase && incomingHost !== publicBase.hostname && retiredHosts.has(incomingHost) &&
          localPath !== "/favicon.ico" && !/^\/(api|vendor)(\/|$)/.test(localPath)) {
        const target = new URL(publicBase);
        target.pathname = path;
        target.search = url.search;
        responseHeaders.set("Location", target.href);
        return new Response(null, { status: 308, headers: responseHeaders });
      }

      if (hsts && secure) responseHeaders.set("Strict-Transport-Security", hsts);

      const metadata = await metadataResponse(localPath, {
        basePath, base: origin + basePath,
        indexingEnabled, clientDir, requestHeaders: request.headers,
        displayName: localPath === "/manifest.webmanifest"
          ? await apiClient.instance(AbortSignal.timeout(5000)).then(instance => instance.displayName).catch(() => undefined)
          : undefined,
      });
      if (metadata) {
        for (const [name, value] of Object.entries(metadata.headers)) responseHeaders.set(name, value);
        if (!indexingEnabled && localPath !== "/favicon.ico") responseHeaders.set("X-Robots-Tag", "noindex, nofollow");
        if (metadata.status === 304) return new Response(null, { status: 304, headers: responseHeaders });
        return send(metadata.status, metadata.type, metadata.body);
      }

      const routeId = matchRoutes(handler.dataRoutes, path, basename)?.at(-1)?.route.id;
      const adminPage = adminRoutes.some(route => route.id === routeId);
      const approvalPage = routeId === "authorize" || routeId === "activate";
      responseHeaders.set("X-Frame-Options", approvalPage ? "DENY" : "SAMEORIGIN");
      responseHeaders.set("Content-Security-Policy", approvalPage ? "frame-ancestors 'none'" : "frame-ancestors 'self'");
      if (approvalPage) responseHeaders.set("Referrer-Policy", "same-origin");
      const noIndex = !indexingEnabled || adminPage || approvalPage || routeId === "editor" || isAccountRoute(routeId) || routeId === "notification-target" || routeId === "artifact" || routeId === "publish" || routeId === "share" || routeId === "collection";
      const robots = noIndex ? "noindex, nofollow" : undefined;
      if (robots) responseHeaders.set("X-Robots-Tag", robots);

      const { signal } = request;
      const headers = new Headers();
      const routeData = request.headers.accept === SHELL_MEDIA_TYPE;
      const artifactOpening = routeId === "artifact" && !head &&
        (!routeData || request.headers[READER_NAVIGATION_HEADER] === "1");
      const contextHeaders = artifactOpening ? ARTIFACT_READER_HEADERS :
        routeId === "share" ? SHARE_READER_HEADERS : routeId === "authorize" ? CLIENT_ADDRESS_HEADERS : [];
      const forwardedHeaders = ["accept-language", "cookie", ...contextHeaders];
      if (adminPage) forwardedHeaders.push("authorization");
      for (const name of forwardedHeaders) {
        const header = request.headers[name];
        if (typeof header === "string") headers.set(name, header);
      }
      headers.set("x-forwarded-proto", secure ? "https" : "http");
      if (artifactOpening) headers.set(READER_NAVIGATION_HEADER, "1");
      if (routeId === "share" && (head || routeData)) headers.set("sec-purpose", "prefetch");
      const context = await handler.query(new Request(url, { headers, signal }));
      responseHeaders.set("Vary", adminPage ? "Accept, Accept-Language, Cookie, Authorization" : "Accept, Accept-Language, Cookie");
      if (context instanceof Response) {
        for (const [name, value] of context.headers) responseHeaders.set(name, value);
        return new Response(head ? null : context.body, { status: context.status, headers: responseHeaders });
      }

      const pageId = context.matches[0].route.id;
      const cookie = context.loaderHeaders[pageId]?.get("set-cookie");
      if (cookie) responseHeaders.set("Set-Cookie", cookie);
      const page = context.loaderData[pageId] as ShellPage;
      if (!("instance" in page) && routeId !== "not-found" && page.page !== "unavailable") {
        page.instance = await apiClient.instance(AbortSignal.any([signal, AbortSignal.timeout(5000)])).catch(() => undefined);
      }
      responseHeaders.set("Content-Language", page.locale);
      if (page.page === "share") {
        if (page.share.kind === "read") {
          responseHeaders.delete("X-Frame-Options");
          responseHeaders.delete("Content-Security-Policy");
        } else if (page.share.kind === "login" || page.share.kind === "passcode") {
          responseHeaders.set("X-Frame-Options", "DENY");
          responseHeaders.set("Content-Security-Policy", "frame-ancestors 'none'");
          if (page.share.kind === "passcode") responseHeaders.set("Referrer-Policy", "same-origin");
        }
      }
      if (context.statusCode >= 400) page.errorStatus = context.statusCode;
      page.robots = robots ?? (context.statusCode >= 400 ? "noindex" : undefined);
      if (!robots && page.robots) responseHeaders.set("X-Robots-Tag", page.robots);
      if (routeData) {
        return send(context.statusCode, SHELL_MEDIA_TYPE, JSON.stringify(page));
      }

      const router = createStaticRouter(handler.dataRoutes, context);
      const state: DocumentState = {
        basename,
        publicBase: origin + basePath,
        script: basePath + assetPrefix + entry.file,
        styles: (entry.css ?? []).map(file => basePath + assetPrefix + file),
        fonts: (entry.assets ?? []).filter(file => /\/InterVariable-[\w-]+\.woff2$/.test(file) && !file.includes("Italic"))
          .map(file => basePath + assetPrefix + file),
        hydration: { loaderData: context.loaderData },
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

export function createWebServer(options?: WebOptions) {
  const serve = createWebHandler(options);
  return createServer(async (request, response) => {
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    try {
      const result = await serve({
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        encrypted: "encrypted" in request.socket && request.socket.encrypted === true,
        signal: controller.signal,
      });
      if (response.destroyed) return;
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) await pipeline(result.body, response);
      else response.end();
    } catch (error) {
      if (!response.destroyed) response.destroy(error as Error);
    }
  });
}
