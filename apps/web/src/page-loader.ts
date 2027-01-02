import type { BrowserRequestOptions, createArtifactClient } from "@reslope/client";
import { ArtifactApiError } from "@reslope/client/error";
import { DIRECTORY_PAGE_SIZES, parseDirectoryPageSize, type ExplorePage, type FeedPage } from "@reslope/contracts/directory";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { parseSkillText } from "@reslope/contracts/skill-text";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import { marked } from "marked";
import { data, redirect } from "react-router";
import { localeCookies, localeFor, type Locale } from "./i18n";
import { loginPath, mountedPath } from "./paths";
import { READER_NAVIGATION_HEADER, sidebarOf, type PageName, type Presentation, type ShellPage } from "./presentation";
import { launchAddress } from "./launch";
import { launchReader } from "./launch-reader";
import { sha256Hex } from "./sha256";

/** Gives every heading an address of its own, made from its words. */
const withAnchors = (html: string) => html.replace(/<h([23])>(.*?)<\/h\1>/g, (_, level: string, words: string) =>
  `<h${level} id="${words.replace(/<[^>]*>|&[^;]+;/g, "").toLowerCase().match(/[a-z0-9]+/g)?.join("-") ?? ""}">${words}</h${level}>`);
function parseAnonymousQuery(params: URLSearchParams): Presentation["query"] & { folder: string; sharing: "all"; scope: "feed" | "pinned" | "owned" | "collab" | "public" } {
  const rawScope = params.get("scope") ?? params.get("tab");
  const scope = rawScope === "owned" || rawScope === "pinned" || rawScope === "collab" || rawScope === "public" ? rawScope : "feed";
  const rawKind = params.get("kind");
  const kind = rawKind === "single" || rawKind === "folder" || rawKind === "document" ? rawKind : "all";
  const n = Number(params.get("page") ?? 0);
  return { page: Number.isSafeInteger(n) ? Math.max(0, Math.min(n, 100000)) : 0, pageSize: parseDirectoryPageSize(params.get("pageSize")), q: (params.get("q") ?? "").trim().slice(0, 200), sort: params.get("sort") === "title" ? "title" : "updated", kind, tags: [], scope, folder: (params.get("folder") ?? "all").slice(0, 100), sharing: "all" };
}

/** The library's Public view for a visitor without an account. */
function publicListing({ sites, total, query }: ExplorePage, most: number): Presentation {
  const items = sites.slice(0, most).map(({ slug, title, kind, updatedAt, thumbnailVersion, status }) =>
    ({ id: slug, title, kind, updatedAt, thumbnailVersion, status, visibility: "public" as const }));
  return { items, total, query: { ...query, scope: "public", folder: "all", sharing: "all" } };
}

function accountListing(page: FeedPage, most: number): Presentation {
  const { sites, entries, total, query, viewer, folders, tagCounts, permissions, cards } = page;
  const item = ({ slug, title, kind, pinned, visibility, updatedAt, authorName, access, relationship, thumbnailVersion, status }: FeedPage["sites"][number]) => {
    const permission = permissions[slug];
    const card = cards?.[slug];
    return { id: slug, title, kind, pinned, visibility, updatedAt, authorName, access, relationship, thumbnailVersion, status,
      versionCount: card?.versionCount, officialVersionId: card?.officialVersionId, takenDownAt: card?.takenDownAt,
      folderId: folders.assign[slug],
      permissions: permission && { canManageSharing: permission.canManageSharing, canDelete: permission.canDelete } };
  };
  return {
    items: sites.slice(0, most).map(item),
    entries: entries?.slice(0, most).map(entry => entry.kind === "artifact" ? entry.slug
      : entry.kind === "template" ? { template: entry.template, workspaceId: entry.workspaceId } : { folder: { id: entry.id, name: entry.name, count: entry.count, tags: folders.folders.find(({ id }) => id === entry.id)?.tags }, items: entry.previews.map(item) }),
    total,
    query,
    viewer: { identityDigest: sha256Hex(viewer.userId), name: viewer.displayName, guest: viewer.guest },
    ...sidebarOf(page),
    tagCounts: tagCounts?.map(({ tag, count }) => ({ tag, count })),
  };
}

export type PageLoaderOptions = {
  readLaunch?: ReturnType<typeof launchReader>;
  apiClient: ReturnType<typeof createArtifactClient>;
  /** The mount prefix, or an empty string. */
  basePath: string;
  /** The address people use. Without it the request's host and `x-forwarded-proto` decide, so a page must pass its own. */
  publicBase?: URL;
  /** The language when the address does not name one. */
  requestLocale: (request: Request) => Locale;
};

/** What makes the library a list of something else than all of it, where a collection is no entry. */
const NARROWING = ["scope", "tab", "folder", "tag", "kind", "sharing", "include_drafts", "include_retired"];
const isWhole = (params: URLSearchParams) => NARROWING.every(name => ["", "all", "feed"].includes(params.get(name)?.trim() ?? ""));

/** The feature of the server behind each list with entries. */
const ENTRIES = { mixed: "mixed-feed", search: "library-search", collections: "collection-entries" };

/** Somebody without an account reads an opened link on the share domain. An address that names a version, a file or comments stays in the reader. */
function elsewhere(publicAddress: string | undefined, url: URL, headers: Headers) {
  if (!publicAddress || ["version", "comments", "thread", "browser"].some(name => url.searchParams.has(name))) return null;
  headers.set("Cache-Control", "no-store");
  return redirect(publicAddress, { status: 302, headers });
}

/** In the desktop app a request also waits until the person has a session, which takes a slow server several answers. The app itself says when a server cannot be reached. */
const timeLimit = import.meta.env.VITE_DESKTOP ? 30_000 : 5000;

/** Builds each page's data from the API. Runs in the web server and in a browser page, so it uses nothing from Node.js. */
export function createPageLoader({ readLaunch, apiClient, basePath, publicBase, requestLocale }: PageLoaderOptions) {
  const basename = basePath || "/";
  const openShortcut = readLaunch ?? (import.meta.env.VITE_DESKTOP && publicBase
    ? launchReader(apiClient, publicBase.origin + basePath) : undefined);
  /** What the server could do when it was last asked, so that the library needs not wait for that answer each time. A list without entries is grouped in the browser. */
  let features: readonly string[] | undefined;
  return async (request: Request, page: PageName, identifier?: string, file?: string) => {
    const url = new URL(request.url);
    const queryLocale = localeFor(url.searchParams.get("lang"));
    const locale = queryLocale ?? requestLocale(request);
    const headers = new Headers();
    if (queryLocale) {
      const secure = (publicBase ?? url).protocol === "https:";
      headers.set("Set-Cookie", `${localeCookies(secure).url}=${queryLocale}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`);
    }
    if (page === "not-found") return data<ShellPage>({ page, locale }, { status: 404, headers });

    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeLimit)]);
      const cookie = request.headers.get("cookie");
      const protocol = request.headers.get("x-forwarded-proto") === "https" ? "https" : "http";
      const browser: BrowserRequestOptions = { signal, ...(cookie ? { credential: { cookie, protocol } } : {}) };
      if (page === "launch") {
        const launch = launchAddress(url, basePath);
        if (!openShortcut || !launch) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        const result = import.meta.env.VITE_DESKTOP || request.headers.has(READER_NAVIGATION_HEADER)
          ? await openShortcut(launch.target, request, browser) : { state: "checking" as const };
        return data<ShellPage>({ page, locale, address: url.pathname, icon: launch.icon, result, instance: undefined }, { headers });
      }
      if (page === "notification-target") {
        const id = identifier ?? "";
        const notification = /^[A-Za-z0-9_-]{1,200}$/.test(id) ? await apiClient.notificationTarget(id, browser).catch(error => {
          if (error instanceof ArtifactApiError && [401, 403, 404].includes(error.status)) return null;
          throw error;
        }) : null;
        const [account, artifact] = notification ? await Promise.all([apiClient.browserAccount(browser),
          apiClient.artifact(notification.slug, { controls: "reader", ...browser, version: notification.scope.versionId }).catch(error => {
            if (error instanceof ArtifactApiError && [401, 403, 404, 410].includes(error.status)) return undefined;
            throw error;
          })]) : [];
        const target = notification && account?.user ? { ...notification, notificationId: id, userId: account.user.id, oidcEnabled: account.oidcEnabled,
          ...(artifact && { artifact, readerBinding: browserRandomId() }) } : null;
        return data<ShellPage>({ page, locale, target }, { headers });
      }
      if (page === "account" || page === "inbox") {
        const [account, instance] = await Promise.all([apiClient.browserAccount(browser), apiClient.instance(signal)]);
        return data<ShellPage>({ page, locale, account, instance }, { headers });
      }
      if (page === "agent-setup" || page === "agent-reference") {
        const origin = publicBase ?? new URL(protocol + "://" + url.host);
        const base = origin.origin + basePath;
        const canonicalUrl = base + (page === "agent-reference" ? "/for-agents/reference" : "/for-agents");
        const [account, instance, guide] = await Promise.all([
          apiClient.browserAccount(browser), apiClient.instance(signal).catch(() => undefined),
          page === "agent-setup" ? { page }
            : apiClient.publishingGuide(origin, signal).then(async markdown => ({
                page, html: withAnchors(await marked.parse(parseSkillText(markdown).body)),
              })),
        ]);
        return data<ShellPage>({ ...guide, base, locale, account, instance, canonicalUrl }, { headers });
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
      if (page === "activate") {
        const [{ oidcEnabled, user }, instance] = await Promise.all([apiClient.browserAccount(browser), apiClient.instance(signal).catch(() => undefined)]);
        const identity = { oidcEnabled, user: user && { displayName: user.displayName, email: user.email } };
        return data<ShellPage>({ page, locale, instance, identity, identityDigest: user && sha256Hex(user.id), code: url.searchParams.get("code") ?? "" }, { headers });
      }
      if (page === "administration") {
        const instance = await apiClient.instance(signal).catch(() => undefined);
        return data<ShellPage>({ page, locale, instance }, { headers });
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
        const leave = result.share.kind === "read" && elsewhere(result.share.publicAddress, url, headers);
        if (leave) return leave;
        const canonicalUrl = result.share.kind === "gone" ? undefined
          : new URL(mountedPath(basename, `/v/${encodeURIComponent(token)}`), url).href;
        return data<ShellPage>({ page, locale, instance, canonicalUrl, share: result.share, token, version, unlockError,
          readerBinding: result.share.kind === "read" ? browserRandomId() : undefined,
          errorStatus: result.share.kind === "read" || result.share.kind === "invitation" ? undefined : result.share.kind === "gone" ? 410 : 403 },
          { headers, status: result.status });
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
        const leave = file ? null : elsewhere(artifact.publicAddress, url, headers);
        if (leave) return leave;
        const instance = await apiClient.instance(signal).catch(() => undefined);
        const previewFile = file ? canonicalPreviewPath(file, artifact.discussion?.packagePaths) : undefined;
        if (previewFile === null) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        const canonicalUrl = new URL(mountedPath(basename, `/s/${encodeURIComponent(slug)}`), url).href;
        return data<ShellPage>({ page, locale, instance, artifact, previewFile, canonicalUrl, readerBinding: browserRandomId() }, { headers });
      }
      const publicView = (url.searchParams.get("scope") ?? url.searchParams.get("tab")) === "public";
      let asked = new URLSearchParams(url.searchParams);
      const grouped = (asked.get("scope") ?? asked.get("tab")) === "collections" && !asked.has("folder");
      // Its tags narrow the collections down, and not what lies in them.
      if (grouped) asked.delete("tag");
      const asking = apiClient.instance(signal).then(instance => { features = instance.features ?? []; return instance; });
      asked.delete("entries");
      const entries = grouped ? "collections" : asked.get("q")?.trim() ? "search" : "mixed";
      if ((grouped || isWhole(asked)) && (features ?? (await asking).features)?.includes(ENTRIES[entries])) {
        // The page shows all of them at once, and the largest page of the server holds nearly as many as a person can have.
        if (grouped) asked = new URLSearchParams({ sort: asked.get("sort") ?? "", pageSize: String(DIRECTORY_PAGE_SIZES.at(-1)) });
        asked.set("entries", entries);
      }
      // A server that sends more than was asked for must not freeze the browser.
      const most = parseDirectoryPageSize(asked.get("pageSize"));
      const [instance, feed] = await Promise.all([asking,
        apiClient.feed(asked, { ...browser, controls: "cards" })
          .then(page => accountListing(page, most))
          .catch(error => {
            if (error instanceof ArtifactApiError && (error.status === 401 || error.status === 403)) return error.status;
            throw error;
          })]);
      const visitor = typeof feed === "number" && (feed === 403 || instance.signInEnabled);
      const result = publicView && visitor ? await apiClient.explore(url.searchParams, signal).then(page => publicListing(page, most)) : feed;
      if (result === 403) return data<ShellPage>({ page: "forbidden", locale, instance }, { status: 403, headers });
      const origin = publicBase ?? new URL(protocol + "://" + url.host);
      const base = origin.origin + basePath;
      const canonicalUrl = new URL(publicView ? mountedPath(basename, "/?scope=public") : basename, origin).href;
      let presentation = result === 401 ? undefined : result;
      if (!instance.signInEnabled && result === 401) {
        const anonymous = await apiClient.anonymousFeed(browser);
        presentation = { items: [], total: 0, query: parseAnonymousQuery(url.searchParams), anonymous };
      }
      return data<ShellPage>({ page: "home", locale, instance, canonicalUrl, presentation }, { headers });
    } catch (error) {
      if (page === "artifact" && error instanceof ArtifactApiError) {
        if (error.status === 404) return data<ShellPage>({ page: "not-found", locale }, { status: 404, headers });
        if (error.status === 403) return data<ShellPage>({ page: "forbidden", locale }, { status: 403, headers });
        if (error.status === 410) return data<ShellPage>({ page: "gone", locale }, { status: 410, headers });
      }
      return data<ShellPage>({ page: "unavailable", locale }, { status: 502, headers });
    }
  };
}
