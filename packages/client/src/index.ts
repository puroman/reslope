import { artifactStatusSchema } from "@reslope/contracts/artifact-status";
import { sharingAudiences } from "@reslope/contracts/sharing-policy";
import type { EditorPage } from "@reslope/contracts/editor";
import type { ArtifactMetadata, BrowserAuthorization, BrowserAccount, BrowserIdentity, BrowserNotificationTarget, BrowserShare, PreviewAddress } from "@reslope/contracts/browser";
import { commentScopeSchema } from "@reslope/contracts/discussions/contracts";
import type { AnonymousFeedPage, ExploreFilters, ExplorePage, FeedFilters, FeedPage } from "@reslope/contracts/directory";
import { serverVersion, type ServerFeature } from "@reslope/contracts/features";
import { browserAnalytics, type PublicInstance } from "@reslope/contracts/instance";

export class ArtifactApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ArtifactApiError";
    this.status = status;
    this.code = code;
  }
}

type BrowserSession = { cookie: string; protocol: "http" | "https" };

export interface BrowserRequestOptions {
  signal?: AbortSignal;
  credential?: BrowserSession;
}

export const CLIENT_ADDRESS_HEADERS = ["x-real-ip", "x-forwarded-for"] as const;
export const SHARE_READER_HEADERS = ["user-agent", ...CLIENT_ADDRESS_HEADERS, "sec-purpose", "purpose", "next-router-prefetch"] as const;
export const ARTIFACT_READER_HEADERS = [...SHARE_READER_HEADERS, "dnt", "sec-gpc"] as const;

export interface FeedRequestOptions {
  signal?: AbortSignal;
  credential?: BrowserSession | { bearer: string };
}

function protectedRead({ signal, credential }: FeedRequestOptions, context?: Headers, allow: readonly string[] = []): RequestInit {
  const headers = new Headers();
  if (credential && "bearer" in credential) headers.set("authorization", `Bearer ${credential.bearer}`);
  if (credential && "cookie" in credential) {
    headers.set("cookie", credential.cookie);
    headers.set("x-forwarded-proto", credential.protocol);
  }
  if (context) {
    for (const name of allow) {
      const value = context.get(name);
      if (value !== null) headers.set(name, value);
    }
  }
  // Explicit credentials must never leave the configured endpoint.
  return { signal, headers, credentials: credential ? "omit" : "same-origin", redirect: "error" };
}

function authorizationOutcome(data: BrowserAuthorization): BrowserAuthorization {
  if (data?.kind === "invalid" && typeof data.title === "string" && typeof data.message === "string") {
    return { kind: "invalid", title: data.title, message: data.message };
  }
  if (data?.kind === "login" && typeof data.returnTo === "string" &&
      /^\/oauth\/authorize(?:\?|$)/.test(data.returnTo) && typeof data.guestSignInEnabled === "boolean") {
    return { kind: "login", returnTo: data.returnTo, guestSignInEnabled: data.guestSignInEnabled };
  }
  if (data?.kind === "redirect" && typeof data.location === "string") {
    const destination = URL.parse(data.location);
    if (destination && !destination.username && !destination.password &&
        !["javascript:", "data:", "blob:", "file:"].includes(destination.protocol)) {
      return { kind: "redirect", location: destination.href };
    }
  }
  if (data?.kind === "consent" && typeof data.requestId === "string" && typeof data.clientName === "string" &&
      (data.clientHost === null || typeof data.clientHost === "string") &&
      (data.accountLabel === null || typeof data.accountLabel === "string") &&
      Array.isArray(data.scopes) && data.scopes.every(scope => typeof scope === "string") &&
      typeof data.returnHost === "string" && ["web", "loopback", "native"].includes(data.returnKind)) {
    const { requestId, clientName, clientHost, accountLabel, scopes, returnHost, returnKind } = data;
    return { kind: "consent", requestId, clientName, clientHost, accountLabel, scopes, returnHost, returnKind };
  }
  throw new Error("Invalid browser authorization response");
}

const exploreKeys = ["page", "pageSize", "q", "sort", "kind"] as const;
const feedKeys = [...exploreKeys, "scope", "tab", "folder", "sharing"] as const;

function directoryParams(filters: FeedFilters | URLSearchParams, authenticated: boolean): URLSearchParams {
  const keys = authenticated ? feedKeys : exploreKeys;
  const params = new URLSearchParams();
  if (filters instanceof URLSearchParams) {
    for (const [name, value] of filters) {
      if (name === "tag" || name === "include_drafts" || name === "include_retired" || keys.some(key => key === name)) params.append(name, value);
    }
    return params;
  }
  for (const key of keys) {
    if (key !== "tab" && filters[key] !== undefined) params.set(key, String(filters[key]));
  }
  for (const tag of filters.tags ?? []) params.append("tag", tag);
  if (filters.includeDrafts) params.set("include_drafts", "1");
  if (filters.includeRetired) params.set("include_retired", "1");
  return params;
}

function assertDirectoryPage(page: ExplorePage | FeedPage) {
  if (!Array.isArray(page?.sites) || !page.sites.every(site => typeof site?.slug === "string") ||
      !Number.isSafeInteger(page.total) || !Number.isSafeInteger(page.query?.page)) {
    throw new Error("Invalid directory response");
  }
}

function readerDetails(data: ArtifactMetadata["details"]): ArtifactMetadata["details"] {
  if (!data || !["public", "unlisted", "private"].includes(data.visibility) || !sharingAudiences.includes(data.audience) ||
      typeof data.pinned !== "boolean" || !Array.isArray(data.tags) || !data.tags.every(tag => typeof tag === "string") ||
      !Array.isArray(data.tagGroups) || !Array.isArray(data.participants)) return;
  return {
    visibility: data.visibility, audience: data.audience, tags: data.tags, pinned: data.pinned,
    tagGroups: data.tagGroups.filter(g => g && typeof g.name === "string" && typeof g.label === "string")
      .map(({ name, label }) => ({ name, label })),
    participants: data.participants.filter(p => p && typeof p.name === "string" && ["author", "committer", "commenter"].includes(p.role) &&
      Number.isInteger(p.tone) && p.tone >= 0 && p.tone < 8 && (p.avatarUrl == null || typeof p.avatarUrl === "string"))
      .map(({ name, avatarUrl, role, tone }) => ({ name, avatarUrl, role, tone })),
  };
}

function readerVisit(visit: ArtifactMetadata["visit"], versionId: string): ArtifactMetadata["visit"] {
  if (!visit || typeof visit.entry !== "string" || !Number.isSafeInteger(visit.versionCount) || visit.versionCount < 1 ||
    !Number.isFinite(visit.createdAt) || !Number.isFinite(visit.updatedAt)) return;
  return { entry: visit.entry, versionCount: visit.versionCount, createdAt: visit.createdAt, updatedAt: visit.updatedAt,
    ...(visit.authorName === null || typeof visit.authorName === "string" ? { authorName: visit.authorName } : {}),
    ...(visit.pinnedVersionId === versionId ? { pinnedVersionId: versionId } : {}) };
}

function readerDiscussion(data: ArtifactMetadata["discussion"], shared: boolean) {
  if (!data || typeof data.siteId !== "string" || !data.siteId || typeof data.filePath !== "string" || !data.filePath ||
      typeof data.packagePaths !== "boolean" || typeof data.oidcEnabled !== "boolean" ||
      (data.userId !== null && typeof data.userId !== "string") || (shared && (typeof data.shareId !== "string" || !data.shareId))) return;
  return { siteId: data.siteId, filePath: data.filePath, packagePaths: data.packagePaths,
    userId: data.userId, oidcEnabled: data.oidcEnabled, ...(shared ? { shareId: data.shareId } : {}) };
}

export function createArtifactClient(options: { baseUrl: string; fetch?: typeof fetch }) {
  const base = new URL(options.baseUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error("Expected an HTTP(S) deployment URL without credentials, query or fragment");
  }
  base.pathname = base.pathname.replace(/\/?$/, "/");
  const fetcher = options.fetch ?? globalThis.fetch;

  async function read(path: string, description: string, init: RequestInit, params?: URLSearchParams) {
    const url = new URL(path, base);
    if (params) url.search = params.toString();
    const headers = new Headers(init.headers);
    headers.set("accept", "application/json");
    const response = await fetcher(url, { ...init, headers });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new ArtifactApiError(response.status, description, typeof error?.code === "string" ? error.code : undefined);
    }
    return response.json();
  }

  async function hasFeature(instance: PublicInstance, feature: ServerFeature, signal?: AbortSignal): Promise<boolean> {
    if (instance.features) return instance.features.includes(feature);
    // Servers up to 0.3.2 list nothing, and these two came together in 0.3.1. The address takes only POST,
    // so a GET changes nothing: 0.3.1 and 0.3.2 refuse the method, and 0.3.0 does not know the address.
    if (feature !== "app-session" && feature !== "comments-overview") return false;
    const { status } = await fetcher(new URL("api/v1/auth/app-session", base), { signal, credentials: "omit", redirect: "error" });
    if (status === 405) return true;
    if (status === 404) return false;
    throw new ArtifactApiError(status, "Unable to find out what the server can do");
  }

  return {
    /** Whether the server can do something. Asks a server without a list once, without credentials. */
    hasFeature,

    /**
     * Whether an app on this device can sign in here. Ask before opening a browser: a server that is too old shows an error there
     * and never returns to the app. "off" means that the server has no sign-in at all.
     */
    async appSignIn(instance: PublicInstance, device: "computer" | "phone", signal?: AbortSignal): Promise<"ready" | "off" | "too-old"> {
      if (!instance.signInEnabled) return "off";
      if (device === "phone" && !await hasFeature(instance, "app-sign-in-phone", signal)) return "too-old";
      return await hasFeature(instance, "app-session", signal) ? "ready" : "too-old";
    },

    async instance(signal?: AbortSignal): Promise<PublicInstance> {
      const data = await read("api/v1/instance", "Unable to load instance settings",
        { signal, credentials: "omit", redirect: "error" });
      if (typeof data?.displayName !== "string" || !data.displayName.trim()) throw new Error("Invalid public instance response");
      const analytics = browserAnalytics(data.analytics);
      return {
        displayName: data.displayName,
        ...serverVersion(data),
        ...(analytics ? { analytics } : {}),
        ...(typeof data.signInEnabled === "boolean" ? { signInEnabled: data.signInEnabled } : {}),
        ...(Array.isArray(data.signInDomains) && data.signInDomains.every((domain: unknown) => typeof domain === "string")
          ? { signInDomains: data.signInDomains } : {}),
        ...(data.signInProvider === "google" ? { signInProvider: "google" as const } : {}),
        ...(typeof data.guestSignInEnabled === "boolean" ? { guestSignInEnabled: data.guestSignInEnabled } : {}),
      };
    },

    async explore(filters: ExploreFilters | URLSearchParams = {}, signal?: AbortSignal): Promise<ExplorePage> {
      const data: ExplorePage = await read("api/v1/explore", "Unable to load public artifacts",
        { signal, credentials: "omit" }, directoryParams(filters, false));
      assertDirectoryPage(data);
      return data;
    },

    async anonymousFeed(options: BrowserRequestOptions = {}): Promise<AnonymousFeedPage> {
      const data = await read("api/v1/anonymous-feed", "Unable to load browser artifacts", protectedRead(options));
      if (!Array.isArray(data?.owned) || !Array.isArray(data?.public)) throw new Error("Invalid anonymous feed");
      return data;
    },

    async feed(filters: FeedFilters | URLSearchParams = {}, options: FeedRequestOptions & { controls?: "cards" } = {}): Promise<FeedPage> {
      const params = directoryParams(filters, true);
      if (options.controls) params.set("controls", options.controls);
      const data: FeedPage = await read("api/v1/feed", "Unable to load your artifact feed",
        protectedRead(options), params);
      assertDirectoryPage(data);
      if (typeof data.viewer?.userId !== "string" || typeof data.viewer.guest !== "boolean" ||
          (data.viewer.displayName !== null && typeof data.viewer.displayName !== "string")) {
        throw new Error("Invalid feed viewer");
      }
      return data;
    },

    async oauthAuthorization(params: URLSearchParams, { gatewayHeaders, ...options }: BrowserRequestOptions & {
      gatewayHeaders?: Headers;
    } = {}): Promise<BrowserAuthorization> {
      const data = await read("api/v1/oauth/authorize", "Unable to load the authorization request",
        protectedRead(options, gatewayHeaders, CLIENT_ADDRESS_HEADERS), params);
      return authorizationOutcome(data);
    },

    async editor(slug: string, query: URLSearchParams, options: BrowserRequestOptions & { previewOrigin?: string } = {}): Promise<EditorPage> {
      const params = new URLSearchParams();
      for (const key of ["version", "pick"]) if (query.has(key)) params.set(key, query.get(key)!);
      if (options.previewOrigin) params.set("preview_origin", options.previewOrigin);
      const init = protectedRead(options);
      const headers = new Headers(init.headers);
      if (query.get("share")) headers.set("x-artifact-share", query.get("share")!);
      if (query.get("t")) headers.set("x-edit-token", query.get("t")!);
      const result = await read("api/v1/artifacts/" + encodeURIComponent(slug) + "/editor", "Unable to load the editor", { ...init, headers }, params);
      if (result?.mode === "denied") return { mode: "denied", readable: result.readable === true };
      if (result?.mode === "reader") return { mode: "reader" };
      if (result?.mode === "picker" && result.picker?.slug === slug && Array.isArray(result.picker.versions)) return result;
      if (result?.mode === "source" && result.source?.slug === slug && result.source.canEdit === true && Array.isArray(result.source.files)) return result;
      throw new Error("Invalid editor response");
    },

    async browserAccount(options: BrowserRequestOptions & { operatorAuthorization?: string | null } = {}): Promise<BrowserAccount> {
      const init = protectedRead(options);
      if (options.operatorAuthorization) {
        const headers = new Headers(init.headers);
        headers.set("authorization", options.operatorAuthorization);
        init.headers = headers;
      }
      const data = await read("api/v1/auth/me", "Unable to load the browser account", init);
      if (typeof data?.oidcEnabled !== "boolean" || (data.user !== null && typeof data.user?.id !== "string")) {
        throw new Error("Invalid browser account response");
      }
      const text = (value: unknown) => typeof value === "string" ? value : null;
      const user = data.user;
      return { oidcEnabled: data.oidcEnabled, ...(data.localOwner === true ? { localOwner: true } : {}), isAdmin: data.isAdmin === true || (Boolean(options.operatorAuthorization) && data.operator === true), user: user && {
        id: user.id, displayName: text(user.displayName), email: text(user.email), avatarUrl: text(user.avatarUrl),
      } };
    },

    async notificationTarget(id: string, options: BrowserRequestOptions = {}): Promise<BrowserNotificationTarget> {
      const data = await read("api/v1/notifications/" + encodeURIComponent(id), "Unable to load the notification", protectedRead(options));
      const scope = commentScopeSchema.safeParse(data?.scope);
      if (!scope.success || typeof data.slug !== "string" || typeof data.title !== "string" ||
          typeof data.filePath !== "string" || typeof data.packagePaths !== "boolean" ||
          typeof data.threadId !== "string" || typeof data.messageId !== "string") throw new Error("Invalid notification response");
      const { slug, title, filePath, packagePaths, threadId, messageId } = data;
      return { slug, title, scope: scope.data, filePath, packagePaths, threadId, messageId };
    },

    async supportsDynamicRegistration(signal?: AbortSignal): Promise<boolean> {
      const metadata = await read(".well-known/oauth-authorization-server", "Unable to load OAuth settings",
        { signal, credentials: "omit", redirect: "error" });
      if (typeof metadata?.issuer !== "string") throw new Error("Invalid authorization server metadata");
      return typeof metadata.registration_endpoint === "string";
    },

    /** Fetch only the public platform guide. It is generated by the API for this deployment. */
    async publishingGuide(publicOrigin: URL, signal?: AbortSignal): Promise<string> {
      const response = await fetcher(new URL("for-agents.md", base), { signal, credentials: "omit", redirect: "error",
        headers: { accept: "text/markdown", host: publicOrigin.host, "x-forwarded-proto": publicOrigin.protocol.slice(0, -1) } });
      if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "text/markdown") {
        throw new ArtifactApiError(response.status, "Unable to load the publishing guide");
      }
      return response.text();
    },

    async browserIdentity(options: BrowserRequestOptions = {}): Promise<BrowserIdentity> {
      const data: BrowserIdentity = await read("api/v1/auth/me", "Unable to load the browser account", protectedRead(options));
      if (typeof data?.oidcEnabled !== "boolean" ||
          (data.user !== null && (!data.user || (data.user.displayName !== null && typeof data.user.displayName !== "string") ||
            (data.user.email !== null && typeof data.user.email !== "string")))) {
        throw new Error("Invalid browser identity response");
      }
      return {
        oidcEnabled: data.oidcEnabled,
        user: data.user && { displayName: data.user.displayName, email: data.user.email },
      };
    },

    async share(token: string, { version, discussion, readerHeaders, ...options }: BrowserRequestOptions & {
      version?: string;
      readerHeaders?: Headers;
      discussion?: boolean;
    } = {}): Promise<BrowserShare> {
      if (!/^[A-Za-z0-9_-]+$/.test(token)) return { kind: "gone" };
      const params = new URLSearchParams();
      if (version) params.set("version", version);
      if (discussion) params.set("controls", "discussion");
      const data: BrowserShare = await read(`api/v1/shares/${token}`, "Unable to load the share",
        protectedRead(options, readerHeaders, SHARE_READER_HEADERS), params);
      if (data?.kind === "gone" || data?.kind === "login" || data?.kind === "passcode" || data?.kind === "forbidden") {
        return { kind: data.kind };
      }
      if (data?.kind !== "read" || typeof data.slug !== "string" || !/^[A-Za-z0-9_-]+$/.test(data.slug) ||
          typeof data.title !== "string" || (data.description !== null && typeof data.description !== "string") ||
          !["single", "folder", "document"].includes(data.artifactKind) ||
          typeof data.version?.id !== "string" || !data.version.id || typeof data.publicCard !== "boolean") {
        throw new Error("Invalid browser share response");
      }
      const { slug, title, description, artifactKind, publicCard } = data;
      const mode = data.mode === "comment" || data.mode === "edit" ? data.mode : "view";
      const visit = discussion && readerVisit(data.visit, data.version.id);
      const scope = discussion && readerDiscussion(data.discussion, true);
      const status = artifactStatusSchema.safeParse(data.status).data;
      return { kind: "read", slug, title, description, artifactKind, mode, version: { id: data.version.id }, publicCard,
        ...(status && { status }),
        ...(discussion && data.forkNeedsLogin === true ? { forkNeedsLogin: true } : {}),
        ...(publicCard && typeof data.cardImageKey === "string" ? { cardImageKey: data.cardImageKey } : {}),
        ...(visit ? { visit } : {}), ...(scope ? { discussion: scope } : {}) };
    },

    /** An address that shows one version without cookies. Pass the page's `binding` to renew it. Never log or share the result. */
    async previewAddress(slug: string, { version, binding, ...options }: BrowserRequestOptions & {
      version?: string;
      binding?: string;
    } = {}): Promise<PreviewAddress> {
      const params = new URLSearchParams();
      if (version) params.set("v", version);
      if (binding !== undefined) params.set("binding", binding);
      const data: PreviewAddress = await read(`api/v1/artifacts/${encodeURIComponent(slug)}/preview-address`, "Unable to open the artifact",
        protectedRead(options), params);
      const { url, versionId, expiresAt } = data ?? {}, opens = typeof url === "string" && URL.parse(url);
      // The app loads this address, so it has to be a preview on the server that was asked.
      if (!opens || opens.origin !== base.origin || opens.username || opens.password || !opens.pathname.startsWith(base.pathname + "api/preview/") ||
          typeof versionId !== "string" || !versionId || typeof data.binding !== "string" || !data.binding ||
          (binding !== undefined && data.binding !== binding) || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) throw new Error("Invalid preview address");
      return { url: opens.href, versionId, binding: data.binding, expiresAt };
    },

    async artifact(slug: string, { version, readerHeaders, controls, ...options }: BrowserRequestOptions & {
      version?: string;
      controls?: "sharing" | "reader";
      readerHeaders?: Headers;
    } = {}): Promise<ArtifactMetadata> {
      const params = new URLSearchParams({ view: readerHeaders ? "reader" : "metadata" });
      if (controls) params.set("controls", controls);
      if (version) params.set("version", version);
      const data: ArtifactMetadata = await read(`api/v1/artifacts/${encodeURIComponent(slug)}`, "Unable to load the artifact",
        protectedRead(options, readerHeaders, ARTIFACT_READER_HEADERS), params);
      if (data?.slug !== slug || typeof data.title !== "string" ||
          (data.description !== null && typeof data.description !== "string") ||
          !["single", "folder", "document"].includes(data.kind) || typeof data.version?.id !== "string") {
        throw new Error("Invalid artifact metadata response");
      }
      const details = controls === "reader" && readerDetails(data.details);
      const visit = controls === "reader" && readerVisit(data.visit, data.version.id);
      const scope = controls === "reader" && readerDiscussion(data.discussion, false);
      const manager = controls ? data.management : undefined;
      const rights = controls === "reader" ? data.permissions : undefined;
      const permissions = rights && {
        canEditContent: rights.canEditContent === true, canRollback: rights.canRollback === true, canReadSource: rights.canReadSource === true,
        ...(typeof rights.canReadAudit === "boolean" && { canReadAudit: rights.canReadAudit }),
        ...(typeof rights.canManageLifecycle === "boolean" && { canManageLifecycle: rights.canManageLifecycle }),
        ...(typeof rights.canRename === "boolean" && { canRename: rights.canRename }),
        ...(typeof rights.canDelete === "boolean" && { canDelete: rights.canDelete }),
        ...(typeof rights.needsLogin === "boolean" && { needsLogin: rights.needsLogin }),
      };
      const management = manager && ["public", "unlisted", "private"].includes(manager.visibility) &&
        (manager.viewerId === null || typeof manager.viewerId === "string") &&
        Array.isArray(manager.emailDomains) && manager.emailDomains.every(domain => typeof domain === "string")
        ? { visibility: manager.visibility, viewerId: manager.viewerId, emailDomains: manager.emailDomains } : undefined;
      const publicCard = controls === "reader" && data.publicCard &&
        (data.publicCard.description === null || typeof data.publicCard.description === "string") &&
        (data.publicCard.imageKey === null || typeof data.publicCard.imageKey === "string")
        ? { description: data.publicCard.description, imageKey: data.publicCard.imageKey } : undefined;
      const status = artifactStatusSchema.safeParse(data.status).data;
      return { slug, title: data.title, description: data.description, kind: data.kind, version: { id: data.version.id },
        ...(status && { status }),
        ...(publicCard ? { publicCard } : {}),
        ...(details ? { details } : {}), ...(visit ? { visit } : {}), ...(scope ? { discussion: scope } : {}),
        ...(permissions?.canEditContent && (data.editorAction === "edit" || data.editorAction === "new-version") ? { editorAction: data.editorAction } : {}),
        ...(controls === "reader" && typeof data.canFork === "boolean" ? { canFork: data.canFork } : {}),
        ...(controls === "reader" && data.forkNeedsLogin === true ? { forkNeedsLogin: true } : {}),
        ...(controls === "reader" && data.forkData === true ? { forkData: true } : {}),
        ...(controls === "reader" && typeof data.dataCopyAllowed === "boolean" ? { dataCopyAllowed: data.dataCopyAllowed } : {}),
        ...(controls === "reader" && data.liveSetup === true ? { liveSetup: true as const } : {}),
        ...(controls === "reader" && (data.dataLevel === "admin" || data.dataLevel === "owner") ? { dataLevel: data.dataLevel } : {}),
        ...(permissions ? { permissions } : {}), ...(management ? { management } : {}) };
    },
  };
}
