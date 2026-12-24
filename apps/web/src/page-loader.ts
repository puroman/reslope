import { ArtifactApiError, type BrowserRequestOptions, type createArtifactClient } from "@reslope/client";
import { parseDirectoryPageSize, type ExplorePage, type FeedPage } from "@reslope/contracts/directory";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { parseSkillText } from "@reslope/contracts/skill-text";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import { marked } from "marked";
import { data, redirect } from "react-router";
import type { AdminRoute } from "./admin-routes";
import { localeFor, URL_LOCALE_COOKIE, type Locale } from "./i18n";
import { loginPath, mountedPath } from "./paths";
import { isAccountRoute, READER_NAVIGATION_HEADER, type PageName, type Presentation, type ShellPage } from "./presentation";
import { sha256Hex } from "./sha256";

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
    viewer: { identityDigest: sha256Hex(viewer.userId), name: viewer.displayName, guest: viewer.guest },
    folders: folders.folders.map(({ id, name }) => ({ id, name })),
    tagGroups: tagGroups?.map(({ name, label }) => ({ name, label })),
    tagCounts: tagCounts?.map(({ tag, count }) => ({ tag, count })),
    kindCounts: { single: kindCounts.single, folder: kindCounts.folder, document: kindCounts.document },
    scopeCounts: scopeCounts && { all: scopeCounts.all, owned: scopeCounts.owned, shared: scopeCounts.shared, pinned: scopeCounts.pinned },
    sharingCounts: sharingCounts && { all: sharingCounts.all, shared: sharingCounts.shared, private: sharingCounts.private },
    folderCounts: { all: counts.all, unfiled: counts.unfiled, byId: Object.fromEntries(folders.folders.map(({ id }) => [id, counts.byId[id] ?? 0])) },
  };
}

export type PageLoaderOptions = {
  apiClient: ReturnType<typeof createArtifactClient>;
  /** The mount prefix, or an empty string. */
  basePath: string;
  /** The address people use. Without it the request's host and `x-forwarded-proto` decide, so a page must pass its own. */
  publicBase?: URL;
  /** The language when the address does not name one. */
  requestLocale: (request: Request) => Locale;
};

/** Builds each page's data from the API. Runs in the web server and in a browser page, so it uses nothing from Node.js. */
export function createPageLoader({ apiClient, basePath, publicBase, requestLocale }: PageLoaderOptions) {
  const basename = basePath || "/";
  return async (request: Request, page: PageName, identifier?: string, adminView?: AdminRoute["view"], file?: string) => {
    const url = new URL(request.url);
    const queryLocale = localeFor(url.searchParams.get("lang"));
    const locale = queryLocale ?? requestLocale(request);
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
      if (page === "activate") {
        const [identity, instance] = await Promise.all([apiClient.browserIdentity(browser), apiClient.instance(signal).catch(() => undefined)]);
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
          readerBinding: result.share.kind === "read" ? browserRandomId() : undefined,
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
        return data<ShellPage>({ page, locale, instance, artifact, previewFile, canonicalUrl, readerBinding: browserRandomId() }, { headers });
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
  };
}
