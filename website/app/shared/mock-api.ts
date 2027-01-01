import type { LiveConnector } from "../../../apps/web/src/live-view";
import {
  ALL_FEATURES,
  INITIAL_ARTIFACTS,
  INITIAL_FOLDERS,
  INITIAL_NOTIFICATIONS,
  INITIAL_TEMPLATES,
  SERVERS,
  TAG_GROUPS,
  USERS,
  type Audience,
  type MockArtifact,
  type MockCommentThread,
  type MockFolder,
  type MockNotification,
  type MockTemplate,
} from "./fixtures";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import type { ShareBinding, SharePanelData } from "@reslope/contracts/share-panel";
import type { CommentMessage, CommentOverview, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function toPolicyAudience(audience: Audience): SharingPolicy["audience"] {
  if (audience === "team") return "tenant";
  if (audience === "signed_in") return "login";
  if (audience === "link") return "anyone";
  return audience;
}

function fromPolicyAudience(audience: SharingPolicy["audience"]): { audience: Audience; visibility: "private" | "unlisted" | "public" } {
  if (audience === "tenant") return { audience: "team", visibility: "private" };
  if (audience === "login") return { audience: "signed_in", visibility: "private" };
  if (audience === "anyone") return { audience: "link", visibility: "unlisted" };
  if (audience === "public") return { audience: "public", visibility: "public" };
  if (audience === "passcode") return { audience: "passcode", visibility: "private" };
  return { audience: "private", visibility: "private" };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export interface MockApiOptions {
  serverId?: string;
  signedIn?: boolean;
  localOwner?: boolean;
}

export interface MockApiController {
  fetch: typeof fetch;
  setServer: (serverId: string) => void;
  setSignedIn: (signedIn: boolean) => void;
  getState: () => {
    serverId: string;
    signedIn: boolean;
    artifacts: MockArtifact[];
    folders: MockFolder[];
  };
}

export function installMockEventSource() {
  const NativeES = globalThis.EventSource;
  class MockEventSource extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSED = 2;
    readyState = 1;
    url: string;
    withCredentials = false;
    onopen: ((this: EventSource, ev: Event) => unknown) | null = null;
    onmessage: ((this: EventSource, ev: MessageEvent) => unknown) | null = null;
    onerror: ((this: EventSource, ev: Event) => unknown) | null = null;
    constructor(url: string | URL) {
      super();
      this.url = String(url);
      queueMicrotask(() => {
        if (this.readyState !== 1) return;
        const ev = new Event("open");
        this.onopen?.call(this as unknown as EventSource, ev);
        this.dispatchEvent(ev);
      });
    }
    close() {
      this.readyState = 2;
    }
  }
  (globalThis as unknown as { EventSource: unknown }).EventSource = function (url: string | URL, init?: EventSourceInit) {
    if (String(url).includes("/api/")) return new MockEventSource(url);
    return NativeES ? new NativeES(url, init) : new MockEventSource(url);
  };
}

export function createMockReslopeApi(options: MockApiOptions = {}): MockApiController {
  let serverId = options.serverId ?? "srv_studio";
  let signedIn = options.signedIn ?? true;
  let localOwner = options.localOwner ?? false;

  const artifacts: MockArtifact[] = clone(INITIAL_ARTIFACTS);
  const folders: MockFolder[] = clone(INITIAL_FOLDERS);
  const threads: MockCommentThread[] = clone(INITIAL_THREADS_FALLBACK());
  const notifications: MockNotification[] = clone(INITIAL_NOTIFICATIONS);
  /** What a notification has besides the text: the artifact and its picture. */
  const inboxItem = (n: MockNotification) => ({
    id: n.id, available: true, createdAt: n.createdAt, readAt: n.read ? n.createdAt + 60_000 : null, mentioned: n.mentioned, author: n.authorName, agent: n.agent, excerpt: n.excerpt, siteTitle: n.title,
    artifact: { slug: n.slug, versionId: n.versionId, thumbnailVersion: artifacts.find(a => a.slug === n.slug)?.thumbnailVersion },
    versionNumber: artifacts.find(a => a.slug === n.slug)?.versions.find(v => v.id === n.versionId)?.number ?? 1, shared: false, shareLabel: null, threadId: n.threadId, messageId: n.messageId,
  });
  const templates: MockTemplate[] = clone(INITIAL_TEMPLATES);
  const findTemplates = (q: string) => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return terms.length ? templates.flatMap(t => {
      const hay = `${t.title} ${t.description} ${t.aliases.join(" ")} ${t.capabilities.join(" ")}`.toLowerCase(), matches = terms.filter(term => hay.includes(term));
      return matches.length ? [{ ...t, matches }] : [];
    }) : [...templates];
  };

  let connections = [
    { id: "con_desktop", clientName: "Reslope for macOS", clientHost: "local", scope: "session", connectedAt: Date.now() - 18 * 86_400_000, lastUsedAt: Date.now() - 12 * 60_000 },
    { id: "con_iphone", clientName: "Reslope for iPhone", clientHost: "iOS 26", scope: "session", connectedAt: Date.now() - 9 * 86_400_000, lastUsedAt: Date.now() - 48 * 60_000 },
    { id: "con_claude", clientName: "Claude Code MCP", clientHost: "studio.reslope.test", scope: "artifacts:write", connectedAt: Date.now() - 5 * 86_400_000, lastUsedAt: Date.now() - 25 * 60_000 },
  ];

  let tokens = [
    { id: "tok_cli", name: "MacBook Pro CLI", createdAt: Date.now() - 14 * 86_400_000, lastUsedAt: Date.now() - 2 * 3_600_000 as number | null, access: "full" as const, scopes: [] as string[], expiresAt: null as number | null },
    { id: "tok_ci", name: "Design Visual Check (CI)", createdAt: Date.now() - 7 * 86_400_000, lastUsedAt: Date.now() - 6 * 3_600_000 as number | null, access: "read" as const, scopes: [] as string[], expiresAt: Date.now() + 60 * 86_400_000 as number | null },
  ];

  let defaultAudience: SharingPolicy["audience"] = "private";
  let defaultComments = true;

  const shareBindings = new Map<string, ShareBinding[]>([
    ["site_croissant", [
      {
        id: "bnd_cr_leo",
        subject: { type: "user", id: USERS.leo.id },
        subjectName: USERS.leo.displayName,
        roleId: "editor",
        revision: 1,
        canEdit: true,
        person: { id: USERS.leo.id, name: USERS.leo.displayName, email: USERS.leo.email, avatarUrl: null },
        access: { inheritedRole: "viewer", opensMainLink: true },
      },
      {
        id: "bnd_cr_priya",
        subject: { type: "user", id: USERS.priya.id },
        subjectName: USERS.priya.displayName,
        roleId: "editor",
        revision: 1,
        canEdit: true,
        person: { id: USERS.priya.id, name: USERS.priya.displayName, email: USERS.priya.email, avatarUrl: null },
        access: { inheritedRole: "viewer", opensMainLink: true },
      },
    ]],
    ["site_q4_nav", [
      {
        id: "bnd_leo",
        subject: { type: "user", id: USERS.leo.id },
        subjectName: USERS.leo.displayName,
        roleId: "editor",
        revision: 1,
        canEdit: true,
        person: { id: USERS.leo.id, name: USERS.leo.displayName, email: USERS.leo.email, avatarUrl: null },
        access: { inheritedRole: "commenter", opensMainLink: true },
      },
      {
        id: "bnd_priya",
        subject: { type: "user", id: USERS.priya.id },
        subjectName: USERS.priya.displayName,
        roleId: "commenter",
        revision: 1,
        canEdit: true,
        person: { id: USERS.priya.id, name: USERS.priya.displayName, email: USERS.priya.email, avatarUrl: null },
        access: { inheritedRole: "commenter", opensMainLink: true },
      },
    ]],
  ]);

  const independentShares = new Map<string, Array<{ id: string; token: string; name: string | null; policy: string; mode: string; createdAt: number; expiresAt: number | null; versionId: string | null }>>([
    ["croissant-cup", [
      { id: "shr_cr1", token: "croissant-club", name: "Hackney Breakfast Club", policy: "public", mode: "edit", createdAt: Date.now() - 8 * 60_000, expiresAt: null, versionId: null },
    ]],
    ["neon-reaper", [
      { id: "shr_neon", token: "night-market", name: "Friday Night Arcade", policy: "public", mode: "view", createdAt: Date.now() - 12 * 60_000, expiresAt: null, versionId: null },
    ]],
    ["q4-design-review", [
      { id: "shr_ext1", token: "q4-review-link", name: "External Design Critique", policy: "public", mode: "comment", createdAt: Date.now() - 2 * 86_400_000, expiresAt: null, versionId: null },
    ]],
  ]);

  const connectorStatus = new Map<string, LiveConnector[]>([
    ["launch-checklist-live", [
      { name: "github", host: "api.github.com", state: "live", hint: "…7Qa2", addedBy: "usr_maya", addedAt: Date.now() - 9 * 86_400_000, stoppedReason: null, lastRunAt: Date.now() - 8 * 60_000, lastResult: "ok",
        declaration: { type: "github", every: "15m", requests: { releases: { get: "/repos/reslope/reslope/releases", into: "releases" } } } as unknown as LiveConnector["declaration"] },
      { name: "stripe", host: "api.stripe.com", state: "needs_key", hint: null, addedBy: null, addedAt: null, stoppedReason: null, lastRunAt: null, lastResult: null,
        declaration: { type: "stripe", every: "1h", requests: { charges: { get: "/v1/charges", into: "sales" } } } as unknown as LiveConnector["declaration"] },
    ]],
  ]);

  const currentServer = () => SERVERS.find(s => s.id === serverId) ?? SERVERS[0];
  const currentUser = () => {
    if (!signedIn) return null;
    const srv = currentServer();
    if (srv.id === "srv_acme") return USERS.sam;
    return { ...USERS.maya, email: srv.account.includes("@") ? srv.account : USERS.maya.email };
  };

  function visibleArtifacts(): MockArtifact[] {
    return artifacts.filter(a => a.serverIds.includes(serverId));
  }

  function statusFor(art: MockArtifact, selectedVersionId?: string) {
    const selectedVer = art.versions.find(v => v.id === selectedVersionId) ?? art.versions[0];
    const latest = art.versions[0];
    const official = art.officialVersionId ? art.versions.find(v => v.id === art.officialVersionId) ?? null : null;
    const replacement = art.retired?.replacementSlug ? artifacts.find(a => a.slug === art.retired?.replacementSlug) : undefined;
    return {
      lifecycle: art.retired
        ? {
            state: "superseded" as const,
            reason: art.retired.reason,
            replacement: replacement ? { slug: replacement.slug, title: replacement.title } : undefined,
          }
        : { state: "active" as const },
      official: official ? { versionId: official.id, number: official.number, revision: 1, setAt: official.createdAt } : null,
      recommended: replacement
        ? { slug: replacement.slug, versionId: replacement.versions[0].id, basis: "replacement" as const }
        : official
          ? { slug: art.slug, versionId: official.id, basis: "official" as const }
          : { slug: art.slug, versionId: latest.id, basis: "latest" as const },
      draft: Boolean(art.draft),
      revision: 1,
      selected: {
        versionId: selectedVer.id,
        role: selectedVer.id === official?.id ? ("official" as const) : selectedVer.id === latest.id ? ("latest" as const) : ("other" as const),
        number: selectedVer.number,
      },
    };
  }

  function toThreadDetail(thr: MockCommentThread): CommentThreadDetail {
    const art = artifacts.find(a => a.slug === thr.siteSlug);
    const messages: CommentMessage[] = thr.messages.map((m, idx) => ({
      id: m.id,
      threadId: thr.id,
      revision: 1,
      createdAt: m.createdAt,
      isRoot: idx === 0,
      editedAt: m.edited ? m.updatedAt : null,
      authorUserId: m.authorId,
      authorDisplayName: m.authorName,
      authorAvatarUrl: null,
      content: { state: "visible", body: m.body, format: "plain" },
      reactions: m.reactions.map(r => ({ ...r })),
    }));
    const anchor: CommentThreadDetail["thread"]["anchor"] =
      thr.anchor.kind === "text" && thr.anchor.quote
        ? {
            kind: "html",
            schemaVersion: 1,
            filePath: thr.anchor.filePath,
            selector: thr.anchor.selector ?? ".quote",
            quote: { exact: thr.anchor.quote },
            viewport: { width: 1280, height: 800 },
          }
        : { kind: "document", schemaVersion: 1, filePath: thr.anchor.filePath };
    return {
      space: { id: `spc_${thr.siteId}_${thr.versionId}`, siteId: thr.siteId, versionId: thr.versionId, entry: { kind: "main" }, createdAt: thr.createdAt },
      thread: {
        id: thr.id,
        revision: 1,
        createdAt: thr.createdAt,
        updatedAt: thr.updatedAt,
        spaceId: `spc_${thr.siteId}_${thr.versionId}`,
        createdBy: thr.messages[0]?.authorId ?? USERS.maya.id,
        anchor,
        context: { schemaVersion: 1, excerpt: thr.anchor.quote ?? null, originalFilePath: thr.anchor.filePath, rendition: null, assetIds: [] },
        resolution: thr.status === "resolved"
          ? { status: "resolved", resolvedBy: USERS.maya.id, resolvedByDisplayName: USERS.maya.displayName, resolvedAt: thr.updatedAt }
          : { status: "open" },
      },
      messages: { total: messages.length, items: messages, nextCursor: null },
      originalVersion: art ? { number: thr.versionNumber, preview: { entry: "index.html", packagePaths: art.kind === "folder" } } : undefined,
      permissions: {
        canReply: signedIn,
        canAssociateResult: signedIn,
        canResolve: signedIn,
        canReopen: signedIn,
        messages: Object.fromEntries(messages.map(m => [m.id, { canEdit: m.authorUserId === currentUser()?.id, canDelete: m.authorUserId === currentUser()?.id }])),
      },
    };
  }

  function makeSharePanel(art: MockArtifact): SharePanelData {
    const bindings = shareBindings.get(art.siteId) ?? [];
    return {
      siteId: art.siteId,
      viewerId: currentUser()?.id ?? null,
      owner: { id: art.authorId, name: art.authorName, email: `${art.authorName.toLowerCase().replace(/\s+/g, ".")}@studio.test`, avatarUrl: null },
      visibility: art.visibility,
      audience: toPolicyAudience(art.audience),
      canManageSharing: signedIn,
      canManageMembers: signedIn,
      canManageAdmins: signedIn,
      canReadAudit: true,
      requiresManagementReason: false,
      bindings,
      bindingCount: bindings.length,
      nextCursor: null,
    };
  }

  function makeLinkState(art: MockArtifact) {
    const folder = folders.find(f => f.id === art.folderId);
    const links = independentShares.get(art.slug)?.length ?? 0;
    const members = shareBindings.get(art.siteId)?.length ?? 0;
    return {
      source: folder?.sharedAudience ? "folder" : "manual",
      sourceId: folder?.sharedAudience ? folder.id : null,
      sourceName: folder?.sharedAudience ? folder.name : null,
      policy: { audience: toPolicyAudience(art.audience), comments: true },
      pending: false,
      revision: 1,
      viewerAccess: { choice: "inherit", effective: "view", inherited: "view", source: "organization" },
      passcode: art.audience === "passcode" ? "RESLOPE-2026" : null,
      organization: { name: currentServer().name, canSelect: true },
      links,
      members,
      canStop: true,
      follow: folder?.sharedAudience ? { source: "folder", sourceId: folder.id, sourceName: folder.name, policy: { audience: toPolicyAudience(folder.sharedAudience), comments: true } } : null,
    };
  }

  const nativeFetch = globalThis.fetch.bind(globalThis);

  const mockFetch: typeof fetch = async (input, init = {}) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const url = new URL(rawUrl, "https://studio.reslope.test");
    const path = url.pathname;

    // The reader asks whether the page of an artifact is there. A page opened from a file may not ask, and it is there.
    if (/\/previews\/[^/]+\/index\.html$/.test(path)) return new Response(null, { headers: { "content-type": "text/html; charset=utf-8" } });
    // Pass through static relative files (previews, assets, fonts)
    if (!path.startsWith("/api/") && path !== "/for-agents.md") {
      return nativeFetch(input, init);
    }

    const readBody = async () => {
      try {
        if (typeof init.body === "string") return JSON.parse(init.body);
        if (input instanceof Request && method !== "GET" && method !== "HEAD") return await input.clone().json();
      } catch {
        return {};
      }
      return {};
    };

    // Publishing guide markdown
    if (path === "/for-agents.md") {
      return new Response(
        `---\nname: publish-to-reslope\nskill_version: studio-mock\n---\n# Publishing to ${currentServer().name}\n\n## Quick start\n\nConnect your AI agent with MCP at \`${currentServer().baseUrl}/mcp\` or install the CLI:\n\n\`\`\`bash\nreslope login --base ${currentServer().baseUrl}\nreslope publish ./dist --title "Q4 Review"\n\`\`\`\n\n## Access levels\n\n- **Private** — only you and invited collaborators\n- **Team** — everyone signed in to ${currentServer().name}\n- **Anyone with the link** — unlisted shareable URL\n- **Public** — discoverable in the public catalog\n`,
        { status: 200, headers: { "content-type": "text/markdown; charset=utf-8" } },
      );
    }

    // Instance
    if (path === "/api/v1/instance") {
      const srv = currentServer();
      return jsonResponse({
        displayName: srv.name,
        version: "0.5.0",
        release: "0.5.0",
        features: [...ALL_FEATURES],
        signInEnabled: !localOwner,
        signInDomains: ["studio.test"],
        signInProvider: "google",
        guestSignInEnabled: false,
      });
    }

    // Auth / me
    if (path === "/api/v1/auth/me") {
      const user = currentUser();
      return jsonResponse({
        oidcEnabled: !localOwner,
        localOwner,
        isAdmin: user?.email.includes("admin") ?? false,
        user: user ? { id: user.id, displayName: user.displayName, email: user.email, avatarUrl: user.avatarUrl } : null,
        uploadLimits: { archiveChunks: 1, shellUploads: 1, archiveChunkBytes: 4_194_304, packageUploads: 1, packagePaths: 1, asyncPackages: 1, archiveMaxBytes: 104_857_600, maxBytes: 314_572_800, maxFileBytes: 262_144_000, maxFiles: 2000 },
      });
    }

    if (path === "/api/v1/auth/logout" && method === "POST") {
      signedIn = false;
      return jsonResponse({ ok: true });
    }

    // Explore (public)
    if (path === "/api/v1/explore") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const sort = url.searchParams.get("sort") === "title" ? "title" : "updated";
      let list = visibleArtifacts().filter(a => a.visibility === "public" && !a.draft && !a.retired);
      if (q) list = list.filter(a => (a.title + " " + a.description + " " + a.tags.join(" ")).toLowerCase().includes(q));
      list.sort(sort === "title" ? (a, b) => a.title.localeCompare(b.title) : (a, b) => b.updatedAt - a.updatedAt);
      return jsonResponse({
        sites: list.map(a => ({
          slug: a.slug, title: a.title, kind: a.kind, updatedAt: a.updatedAt, thumbnailVersion: a.thumbnailVersion, status: statusFor(a),
        })),
        total: list.length,
        query: { page: 0, pageSize: 24, q, sort, kind: "all", tags: [] },
      });
    }

    // Feed
    if (path === "/api/v1/feed") {
      if (!signedIn) return jsonResponse({ error: "Sign in required" }, 401);
      const user = currentUser()!;
      const rawScope = url.searchParams.get("scope") ?? url.searchParams.get("tab") ?? "feed";
      const scope = (["feed", "pinned", "owned", "collab", "public"].includes(rawScope) ? rawScope : "feed") as "feed" | "pinned" | "owned" | "collab" | "public";
      const folder = url.searchParams.get("folder") ?? "all";
      const q = (url.searchParams.get("q") ?? "").trim();
      const sort = url.searchParams.get("sort") === "title" ? "title" : "updated";
      const kind = (url.searchParams.get("kind") ?? "all") as "all" | "single" | "folder" | "document";
      const tags = url.searchParams.getAll("tag").filter(Boolean);
      const includeDrafts = url.searchParams.get("include_drafts") === "1";
      const includeRetired = url.searchParams.get("include_retired") === "1";
      const page = Math.max(0, Number(url.searchParams.get("page") ?? 0) || 0);
      const pageSize = Math.max(1, Math.min(100, Number(url.searchParams.get("pageSize") ?? 24) || 24));

      let list = visibleArtifacts();
      if (!includeDrafts && !q) list = list.filter(a => !a.draft || a.authorId === user.id);
      if (!includeRetired && !q) list = list.filter(a => !a.retired);
      if (scope === "pinned") list = list.filter(a => a.pinned);
      else if (scope === "owned") list = list.filter(a => a.authorId === user.id);
      else if (scope === "collab") list = list.filter(a => a.authorId !== user.id);
      else if (scope === "public") list = list.filter(a => a.visibility === "public");

      if (folder === "unfiled") list = list.filter(a => !a.folderId);
      else if (folder !== "all") list = list.filter(a => a.folderId === folder);
      if (kind !== "all") list = list.filter(a => a.kind === kind);
      if (tags.length) list = list.filter(a => tags.every(tag => a.tags.includes(tag)));
      if (q) {
        const needle = q.toLowerCase();
        list = list.filter(a => (a.title + " " + a.description + " " + a.slug + " " + a.tags.join(" ")).toLowerCase().includes(needle));
      }
      list = [...list].sort(sort === "title" ? (a, b) => a.title.localeCompare(b.title) : (a, b) => b.updatedAt - a.updatedAt);

      const tagMap = new Map<string, number>();
      for (const a of [...visibleArtifacts(), ...folders]) for (const tag of a.tags ?? []) tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
      const tagCounts = [...tagMap.entries()].sort((a, b) => b[1] - a[1]).map(([tag, count]) => ({ tag, count }));
      const assign = Object.fromEntries(visibleArtifacts().filter(a => a.folderId).map(a => [a.slug, a.folderId!]));

      const activeVisible = visibleArtifacts().filter(a => (!a.retired) && (!a.draft || a.authorId === user.id));
      const pinnedVisible = activeVisible.filter(a => a.pinned);
      const toFeedSite = (a: MockArtifact) => ({
        slug: a.slug,
        title: a.title,
        kind: a.kind,
        pinned: a.pinned,
        visibility: a.visibility,
        updatedAt: a.updatedAt,
        authorName: a.authorName,
        access: a.audience,
        relationship: a.authorId === user.id ? "owned" : "team",
        thumbnailVersion: a.thumbnailVersion,
        ...(a.iconVersion ? { iconVersion: a.iconVersion } : {}),
        status: statusFor(a),
      });
      const byId = Object.fromEntries(folders.map(f => [f.id, activeVisible.filter(a => a.folderId === f.id).length]));
      const unfiled = activeVisible.filter(a => !a.folderId).length;

      // Collections as entries of the list, and in a search also templates, as docs/API.md describes for `entries`.
      const wanted = url.searchParams.get("entries"), searching = wanted === "search", whole = scope === "feed" && folder === "all";
      if (searching && !q) return jsonResponse({ error: "Enter something to search for" }, 400);
      const collections = !wanted || !whole || (searching && (kind !== "all" || tags.length)) ? [] : folders.flatMap(({ id, name, createdAt }) => {
        const inside = (searching ? activeVisible : list).filter(a => a.folderId === id).sort((a, b) => b.updatedAt - a.updatedAt), time = inside[0]?.updatedAt ?? createdAt;
        if (searching ? !name.toLowerCase().includes(q.toLowerCase()) : !inside.length) return [];
        return [{ title: name, time, entry: { kind: "collection", id, name, count: inside.length, updatedAt: time, previews: inside.slice(0, 3).map(toFeedSite) } }];
      });
      const ordered = [
        ...list.filter(a => searching || !collections.some(({ entry }) => entry.id === a.folderId)).map(a => ({ title: a.title, time: a.updatedAt, artifact: a, entry: { kind: "artifact", slug: a.slug } })),
        ...collections,
        ...(searching && whole && kind === "all" && !tags.length ? findTemplates(q).map(template => ({ title: template.title, time: 0, entry: { kind: "template", template, workspaceId: "tnt_studio" } })) : []),
      ].sort((a, b) => sort === "title" ? a.title.localeCompare(b.title) : b.time - a.time);
      const shown = ordered.slice(page * pageSize, (page + 1) * pageSize);
      const slice = wanted ? shown.flatMap(each => "artifact" in each ? [each.artifact] : []) : list.slice(page * pageSize, (page + 1) * pageSize);

      return jsonResponse({
        ...(wanted && { entries: shown.map(({ entry }) => entry) }),
        sites: slice.map(toFeedSite),
        pinnedSites: pinnedVisible.slice(0, 12).map(toFeedSite),
        scopeCounts: {
          feed: activeVisible.length,
          pinned: pinnedVisible.length,
          owned: activeVisible.filter(a => a.authorId === user.id).length,
          collab: activeVisible.filter(a => a.authorId !== user.id).length,
          public: activeVisible.filter(a => a.visibility === "public").length,
        },
        counts: { byId, unfiled },
        total: wanted ? ordered.length : list.length,
        query: { page, pageSize, q, sort, kind, tags, scope, folder, sharing: "all", includeDrafts, includeRetired },
        viewer: { userId: user.id, displayName: user.displayName, guest: false },
        folders: { folders: folders.map(f => ({ id: f.id, name: f.name, tags: f.tags, createdAt: f.createdAt })), assign },
        tagCounts,
        permissions: Object.fromEntries(slice.map(a => [a.slug, { canManageSharing: true, canDelete: a.authorId === user.id }])),
        cards: Object.fromEntries(slice.map(a => [a.slug, { versionCount: a.versions.length, officialVersionId: a.officialVersionId, takenDownAt: null }])),
      });
    }

    // Folders
    if (path === "/api/v1/me/folders" && method === "GET") {
      const assign = Object.fromEntries(visibleArtifacts().filter(a => a.folderId).map(a => [a.slug, a.folderId!]));
      return jsonResponse({ folders: folders.map(f => ({ id: f.id, name: f.name, tags: f.tags, createdAt: f.createdAt })), assign });
    }
    if (path === "/api/v1/me/folders" && method === "POST") {
      const body = await readBody();
      const folder: MockFolder = { id: `fld_${Date.now().toString(36)}`, name: String(body.name || "Untitled").trim(), createdAt: Date.now() };
      folders.push(folder);
      return jsonResponse({ folder });
    }
    const folderMatch = /^\/api\/v1\/me\/folders\/([^/]+)$/.exec(path);
    if (folderMatch) {
      const id = decodeURIComponent(folderMatch[1]);
      if (method === "PATCH") {
        const body = await readBody();
        const found = folders.find(f => f.id === id);
        if (found && body.name) found.name = String(body.name).trim();
        if (found && Array.isArray(body.tags)) found.tags = body.tags.map(String);
        return jsonResponse({ ok: true, folder: found });
      }
      if (method === "DELETE") {
        const idx = folders.findIndex(f => f.id === id);
        if (idx >= 0) folders.splice(idx, 1);
        for (const a of artifacts) if (a.folderId === id) a.folderId = null;
        return jsonResponse({ ok: true });
      }
    }
    if (path === "/api/v1/me/folders/import" && method === "POST") {
      return jsonResponse({ ok: true, imported: 0 });
    }

    // Pins
    if (path === "/api/v1/me/pins" && method === "GET") {
      return jsonResponse({ slugs: visibleArtifacts().filter(a => a.pinned).map(a => a.slug) });
    }
    if (path === "/api/v1/me/pins" && method === "POST") {
      return jsonResponse({ slugs: visibleArtifacts().filter(a => a.pinned).map(a => a.slug) });
    }
    const pinMatch = /^\/api\/v1\/me\/pins\/([^/]+)$/.exec(path);
    if (pinMatch) {
      const slug = decodeURIComponent(pinMatch[1]);
      const art = artifacts.find(a => a.slug === slug);
      if (art) art.pinned = method === "PUT";
      return jsonResponse({ ok: true, slugs: visibleArtifacts().filter(a => a.pinned).map(a => a.slug) });
    }

    // Sharing move & preferences
    if (path === "/api/v1/me/sharing/move" && method === "POST") {
      const body = await readBody();
      const slugs: string[] = Array.isArray(body.slugs) ? body.slugs : [];
      const targetFolder: string | null = body.folderId ?? null;
      const items = slugs.map(s => {
        const a = artifacts.find(x => x.slug === s);
        if (a) a.folderId = targetFolder;
        return { slug: s, title: a?.title ?? s, tenantName: currentServer().name, source: "manual", sourceName: null, changed: false, before: { audience: toPolicyAudience(a?.audience ?? "private"), comments: true }, after: { audience: toPolicyAudience(a?.audience ?? "private"), comments: true } };
      });
      return jsonResponse({ items, unchanged: items.length, excluded: 0, confirmation: "ok", applied: true });
    }
    if (path === "/api/v1/me/sharing/preferences") {
      if (method === "PUT" || method === "PATCH") {
        const body = await readBody();
        if (body.policy === null) {
          defaultAudience = "tenant";
          defaultComments = true;
        } else {
          if (body.policy?.audience) defaultAudience = body.policy.audience;
          if (typeof body.policy?.comments === "boolean") defaultComments = body.policy.comments;
        }
      }
      const ws = { id: "tnt_studio", name: currentServer().name, disabledAt: null };
      return jsonResponse({
        policy: { audience: defaultAudience, comments: defaultComments },
        tenantPolicy: { audience: "tenant", comments: true },
        inherited: false,
        revision: "1",
        defaultTenant: ws,
        tenants: [ws],
        canSelectOrganization: true,
        viewerAccess: { choice: "inherit", effective: "view", inherited: "view", source: "organization" },
      });
    }
    if (path === "/api/v1/me/sharing/scopes") {
      return jsonResponse({
        enabled: false,
        revision: 1,
        name: "All my artifacts",
        folderId: null,
        url: `${currentServer().baseUrl}/c/studio-design`,
        policy: { audience: defaultAudience, comments: defaultComments },
        canSelectOrganization: true,
        emailDomains: ["studio.test"],
        folders: folders.length,
        eligible: visibleArtifacts().length,
        following: 2,
        excluded: 0,
        custom: 2,
        scopes: folders.map(f => ({
          enabled: Boolean(f.sharedAudience),
          revision: 1,
          name: f.name,
          folderId: f.id,
          url: f.sharedAudience ? `${currentServer().baseUrl}/c/${f.id}` : null,
          policy: { audience: toPolicyAudience(f.sharedAudience ?? "private"), comments: true },
          canSelectOrganization: true,
          folders: 1,
          eligible: visibleArtifacts().filter(a => a.folderId === f.id).length,
          following: 1,
          excluded: 0,
          custom: 0,
        })),
      });
    }
    if (path === "/api/v1/me/sharing/summary") {
      return jsonResponse({ sharedFolders: folders.filter(f => f.sharedAudience).map(f => f.name) });
    }

    // Account: connections, tokens, adopt, jobs
    if (path === "/api/v1/me/connections") return jsonResponse({ connections });
    const conDel = /^\/api\/v1\/me\/connections\/([^/]+)$/.exec(path);
    if (conDel && method === "DELETE") {
      connections = connections.filter(c => c.id !== decodeURIComponent(conDel[1]));
      return jsonResponse({ ok: true });
    }
    if (path === "/api/v1/me/tokens") {
      if (method === "POST") {
        const body = await readBody();
        const id = `tok_${Date.now().toString(36)}`;
        const access = body.access === "read" ? "read" : "full";
        tokens = [{ id, name: String(body.name || "Personal token"), createdAt: Date.now(), lastUsedAt: null, access, scopes: [], expiresAt: null }, ...tokens];
        return jsonResponse({ id, token: `rslp_demo_${id}_secret_preview_only`, access });
      }
      return jsonResponse({ tokens });
    }
    const tokDel = /^\/api\/v1\/me\/tokens\/([^/]+)$/.exec(path);
    if (tokDel && method === "DELETE") {
      tokens = tokens.filter(t => t.id !== decodeURIComponent(tokDel[1]));
      return jsonResponse({ ok: true });
    }
    if (path === "/api/v1/me/adopt") {
      if (method === "POST") return jsonResponse({ adopted: 0 });
      return jsonResponse({ sites: [] });
    }
    if (path === "/api/v1/uploads/jobs") {
      return jsonResponse({ jobs: [] });
    }

    // Notifications
    if (path === "/api/v1/notifications") {
      if (method === "POST") {
        const body = await readBody();
        if (body.id) {
          const item = notifications.find(n => n.id === body.id);
          if (item) item.read = true;
        } else if (body.through) {
          for (const n of notifications) if (n.createdAt <= body.through) n.read = true;
        }
        return jsonResponse({ ok: true });
      }
      if (url.searchParams.get("badge") === "1") {
        return jsonResponse({ hasUnread: notifications.some(n => !n.read) });
      }
      const unreadOnly = url.searchParams.get("unread") === "1";
      const filtered = unreadOnly ? notifications.filter(n => !n.read) : notifications;
      return jsonResponse({
        items: filtered.map(inboxItem),
        nextCursor: null,
      });
    }
    const notifMatch = /^\/api\/v1\/notifications\/([^/]+)$/.exec(path);
    if (notifMatch) {
      const n = notifications.find(x => x.id === decodeURIComponent(notifMatch[1]));
      if (!n) return jsonResponse({ error: "Not found" }, 404);
      n.read = true;
      return jsonResponse({
        slug: n.slug,
        title: n.title,
        scope: { siteId: n.siteId, versionId: n.versionId, entry: { kind: "main" } },
        filePath: n.filePath,
        packagePaths: false,
        threadId: n.threadId,
        messageId: n.messageId,
      });
    }

    // Templates
    if (path === "/api/v1/templates" && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const scope = url.searchParams.get("scope");
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? 18) || 18));
      const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
      const list = findTemplates(q).filter(t => !scope || t.scope === scope);
      return jsonResponse({
        workspaceId: "tnt_studio",
        workspaceName: currentServer().name,
        canPublishWorkspace: true,
        workspaces: [{ workspaceId: "tnt_studio", workspaceName: currentServer().name }],
        templates: list.slice(offset, offset + limit),
        total: list.length,
      });
    }
    if (path === "/api/v1/templates" && method === "POST") {
      const body = await readBody();
      const srcArt = artifacts.find(a => a.slug === body.slug) ?? artifacts[0];
      const tpl: MockTemplate = {
        id: `tpl_${Date.now().toString(36)}`,
        title: String(body.title || srcArt.title),
        description: String(body.description || srcArt.description),
        kind: srcArt.kind,
        scope: body.scope === "workspace" ? "workspace" : "personal",
        versionId: srcArt.versions[0].id,
        canManage: true,
        aliases: Array.isArray(body.aliases) ? body.aliases : [],
        capabilities: srcArt.uses,
        matches: srcArt.tags,
        files: srcArt.files,
        fileCount: srcArt.files.length,
        byteSize: srcArt.versions[0].byteSize,
        entry: "index.html",
        instructions: String(body.instructions || ""),
        previewSlug: srcArt.slug,
        updatedAt: Date.now(),
      };
      templates.unshift(tpl);
      return jsonResponse(tpl);
    }
    const tplSource = /^\/api\/v1\/templates\/source\/([^/]+)$/.exec(path);
    if (tplSource) {
      const art = artifacts.find(a => a.slug === decodeURIComponent(tplSource[1])) ?? artifacts[0];
      return jsonResponse({
        id: `src_${art.slug}`,
        sourceSlug: art.slug,
        title: art.title,
        description: art.description,
        kind: art.kind,
        scope: "personal",
        versionId: art.versions[0].id,
        canManage: true,
        aliases: [],
        capabilities: art.uses,
        matches: art.tags,
        files: art.files,
        fileCount: art.files.length,
        byteSize: art.versions[0].byteSize,
        entry: "index.html",
        instructions: "",
        workspaceId: "tnt_studio",
        workspaceName: currentServer().name,
        canPublishWorkspace: true,
      });
    }
    const tplUse = /^\/api\/v1\/templates\/([^/]+)\/use$/.exec(path);
    if (tplUse && method === "POST") {
      const tpl = templates.find(t => t.id === decodeURIComponent(tplUse[1])) ?? templates[0];
      const body = await readBody();
      const slug = `copy-${Date.now().toString(36).slice(-5)}`;
      const baseArt = artifacts.find(a => a.slug === tpl.previewSlug) ?? artifacts[0];
      const verId = `ver_${slug}_v1`;
      const created: MockArtifact = {
        ...clone(baseArt),
        siteId: `site_${slug}`,
        slug,
        title: String(body.title || `${tpl.title} (copy)`),
        audience: "private",
        visibility: "private",
        pinned: false,
        officialVersionId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        versions: [{ id: verId, number: 1, createdAt: Date.now(), authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: tpl.byteSize, fileCount: tpl.fileCount, entry: "index.html" }],
        serverIds: [serverId],
      };
      artifacts.unshift(created);
      return jsonResponse({ templateId: tpl.id, slug, title: created.title, versionId: verId });
    }
    const tplOne = /^\/api\/v1\/templates\/([^/]+)$/.exec(path);
    if (tplOne) {
      const id = decodeURIComponent(tplOne[1]);
      const tpl = templates.find(t => t.id === id);
      if (!tpl) return jsonResponse({ error: "Not found" }, 404);
      if (method === "PATCH") {
        const body = await readBody();
        if (body.title) tpl.title = String(body.title);
        if (typeof body.description === "string") tpl.description = body.description;
        if (typeof body.instructions === "string") tpl.instructions = body.instructions;
        return jsonResponse(tpl);
      }
      if (method === "DELETE") {
        const idx = templates.findIndex(t => t.id === id);
        if (idx >= 0) templates.splice(idx, 1);
        return jsonResponse({ ok: true });
      }
      return jsonResponse(tpl);
    }

    // Collection reader
    const colMatch = /^\/api\/v1\/collections\/([^/]+)$/.exec(path);
    if (colMatch) {
      const items = visibleArtifacts().filter(a => !a.draft && !a.retired);
      return jsonResponse({
        state: "ready",
        name: "Product Design Collection",
        owner: USERS.maya.displayName,
        folders: folders.map(f => ({ id: f.id, name: f.name, count: items.filter(a => a.folderId === f.id).length })),
        items: items.map(a => ({ slug: a.slug, folderId: a.folderId, title: a.title, tenantName: currentServer().name, updatedAt: a.updatedAt, comments: true })),
      });
    }

    // Independent share link
    const shareUnlock = /^\/api\/v1\/shares\/([^/]+)\/unlock$/.exec(path);
    if (shareUnlock && method === "POST") {
      return jsonResponse({ ok: true });
    }
    const shareMatch = /^\/api\/v1\/shares\/([^/]+)$/.exec(path);
    if (shareMatch) {
      const token = decodeURIComponent(shareMatch[1]);
      if (token === "passcode-demo") return jsonResponse({ kind: "passcode" });
      if (token === "expired-demo") return jsonResponse({ kind: "gone" });
      const art = artifacts[0];
      return jsonResponse({
        kind: "read",
        slug: art.slug,
        title: art.title,
        description: art.description,
        artifactKind: art.kind,
        mode: "comment",
        version: { id: art.versions[0].id },
        publicCard: true,
        uses: art.uses,
        status: statusFor(art),
        visit: { entry: "index.html", versionCount: art.versions.length, createdAt: art.createdAt, updatedAt: art.updatedAt, authorName: art.authorName },
        discussion: { siteId: art.siteId, filePath: "index.html", packagePaths: art.kind === "folder", shareId: "shr_ext1", userId: currentUser()?.id ?? null, oidcEnabled: true },
      });
    }

    // OAuth & Device approval
    if (path === "/api/v1/oauth/authorize") {
      if (method === "POST") return jsonResponse({ redirectTo: "/?authorized=1" });
      return jsonResponse({
        kind: "consent",
        requestId: "req_mcp_demo",
        clientName: "Claude Code",
        clientHost: "localhost",
        accountLabel: currentUser()?.displayName ?? "Maya Chen",
        accountEmail: currentUser()?.email ?? "maya@studio.test",
        scopes: ["artifacts:read", "artifacts:write", "comments:write"],
        returnHost: "127.0.0.1:49152",
        returnKind: "loopback",
      });
    }
    if (path === "/api/v1/device/approve" && method === "POST") {
      return jsonResponse({ ok: true, approved: true });
    }

    // Quick publish (POST /api/v1/artifacts or upload session)
    if (path === "/api/v1/artifacts" && method === "POST") {
      const slug = `upload-${Date.now().toString(36).slice(-5)}`;
      const verId = `ver_${slug}_v1`;
      const created: MockArtifact = {
        ...clone(artifacts[0]),
        siteId: `site_${slug}`,
        slug,
        title: "Uploaded Prototype",
        audience: fromPolicyAudience(defaultAudience).audience,
        visibility: fromPolicyAudience(defaultAudience).visibility,
        pinned: false,
        officialVersionId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        versions: [{ id: verId, number: 1, createdAt: Date.now(), authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 12_400, fileCount: 1, entry: "index.html" }],
        serverIds: [serverId],
      };
      artifacts.unshift(created);
      return jsonResponse({ slug, url: `/s/${slug}`, title: created.title, kind: "single", versionId: verId });
    }

    // Artifact sub-routes
    const artMatch = /^\/api\/v1\/artifacts\/([^/]+)(\/.*)?$/.exec(path);
    if (artMatch) {
      const slug = decodeURIComponent(artMatch[1]);
      const rest = artMatch[2] ?? "";
      const art = artifacts.find(a => a.slug === slug);
      if (!art) return jsonResponse({ error: "Not found", code: "not_found" }, 404);

      if (rest === "" || rest === "/") {
        if (method === "PATCH") {
          const body = await readBody();
          if (typeof body.title === "string" && body.title.trim()) {
            art.title = body.title.trim();
            art.updatedAt = Date.now();
          }
          return jsonResponse({ ok: true, slug: art.slug, title: art.title });
        }
        if (method === "DELETE") {
          const idx = artifacts.findIndex(a => a.slug === slug);
          if (idx >= 0) artifacts.splice(idx, 1);
          return jsonResponse({ ok: true });
        }
        const versionParam = url.searchParams.get("version") ?? url.searchParams.get("version_id") ?? undefined;
        const selected = art.versions.find(v => v.id === versionParam) ?? art.versions[0];
        const user = currentUser();
        return jsonResponse({
          slug: art.slug,
          title: art.title,
          description: art.description,
          kind: art.kind,
          version: { id: selected.id },
          status: statusFor(art, selected.id),
          uses: art.uses,
          ...(art.liveSetup ? { liveSetup: true, dataLevel: "owner" } : {}),
          publicCard: { description: art.description, imageKey: art.thumbnailVersion },
          details: {
            visibility: art.visibility,
            audience: toPolicyAudience(art.audience),
            tags: art.tags,
            tagGroups: TAG_GROUPS.map(({ name, label }) => ({ name, label })),
            participants: [
              { name: art.authorName, avatarUrl: null, role: "author", tone: USERS.maya.tone },
              { name: USERS.leo.displayName, avatarUrl: null, role: "commenter", tone: USERS.leo.tone },
              { name: USERS.priya.displayName, avatarUrl: null, role: "commenter", tone: USERS.priya.tone },
            ],
            pinned: art.pinned,
          },
          visit: {
            entry: "index.html",
            versionCount: art.versions.length,
            createdAt: art.createdAt,
            updatedAt: art.updatedAt,
            authorName: art.authorName,
            ...(versionParam ? { pinnedVersionId: selected.id } : {}),
          },
          discussion: {
            siteId: art.siteId,
            filePath: "index.html",
            packagePaths: art.kind === "folder",
            userId: user?.id ?? null,
            oidcEnabled: !localOwner,
          },
          permissions: {
            canEditContent: signedIn,
            canRollback: signedIn,
            canReadSource: true,
            canReadAudit: true,
            canManageLifecycle: signedIn,
            canRename: signedIn,
            canSaveTemplate: signedIn,
            canDelete: signedIn && art.authorId === user?.id,
          },
          management: {
            visibility: art.visibility,
            viewerId: user?.id ?? null,
            emailDomains: ["studio.test"],
          },
        });
      }

      if (rest === "/versions") {
        const user = currentUser();
        return jsonResponse({
          currentVersionId: art.versions[0].id,
          versions: art.versions.map((v, idx) => ({
            id: v.id,
            number: v.number,
            current: idx === 0,
            official: v.id === art.officialVersionId,
            fileCount: v.fileCount,
            createdAt: v.createdAt,
            source: idx === 0 && v.number > 1 ? "edit" : "upload",
            actor: { name: v.authorName, own: v.authorId === user?.id },
          })),
        });
      }

      if (rest === "/rollback" && method === "POST") {
        const body = await readBody();
        const prev = art.versions.find(v => v.id === body.versionId) ?? art.versions[0];
        const nextNum = (art.versions[0]?.number ?? 1) + 1;
        const ver = {
          id: `ver_${art.slug}_v${nextNum}`,
          number: nextNum,
          createdAt: Date.now(),
          authorId: currentUser()?.id ?? USERS.maya.id,
          authorName: currentUser()?.displayName ?? USERS.maya.displayName,
          official: false,
          byteSize: prev.byteSize,
          fileCount: prev.fileCount,
          entry: prev.entry,
        };
        art.versions.unshift(ver);
        art.updatedAt = Date.now();
        return jsonResponse({ ok: true, versionId: ver.id, number: ver.number });
      }

      if (rest === "/likes") {
        if (method === "PUT") {
          const body = await readBody();
          const want = Boolean(body.liked);
          if (want !== art.likes.liked) {
            art.likes.liked = want;
            art.likes.count += want ? 1 : -1;
          }
        }
        return jsonResponse({ count: art.likes.count, liked: art.likes.liked, latest: [] });
      }

      if (rest === "/sharing") {
        if (method === "PUT" || method === "PATCH") {
          const body = await readBody();
          if (body.visibility) {
            const v = String(body.visibility);
            if (v === "team") { art.audience = "team"; art.visibility = "private"; }
            else if (v === "unlisted") { art.audience = "link"; art.visibility = "unlisted"; }
            else if (v === "public") { art.audience = "public"; art.visibility = "public"; }
            else { art.audience = "private"; art.visibility = "private"; }
          }
        }
        if (url.searchParams.get("q")) {
          const q = url.searchParams.get("q")!.toLowerCase();
          const bindings = shareBindings.get(art.siteId) ?? [];
          const members = Object.values(USERS)
            .filter(u => u.id !== currentUser()?.id && (u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)))
            .map(u => ({
              person: { id: u.id, name: u.displayName, email: u.email, avatarUrl: null },
              binding: bindings.find(b => b.subject.id === u.id) ?? null,
              access: { inheritedRole: art.audience === "team" ? "commenter" : null, opensMainLink: art.audience === "team" },
            }));
          return jsonResponse({ members });
        }
        return jsonResponse(makeSharePanel(art));
      }

      if (rest === "/main-sharing") {
        if (method === "PUT" || method === "PATCH") {
          const body = await readBody();
          if (body.audience) {
            const mapped = fromPolicyAudience(body.audience);
            art.audience = mapped.audience;
            art.visibility = mapped.visibility;
          }
        }
        if (method === "DELETE") {
          art.audience = "private";
          art.visibility = "private";
          shareBindings.set(art.siteId, []);
          independentShares.set(art.slug, []);
        }
        return jsonResponse(makeLinkState(art));
      }

      if (rest === "/shares") {
        const list = independentShares.get(art.slug) ?? [];
        if (method === "POST") {
          const body = await readBody();
          const created = {
            id: `shr_${Date.now().toString(36)}`,
            token: `link-${Date.now().toString(36).slice(-5)}`,
            name: body.name ? String(body.name) : null,
            policy: String(body.policy ?? "public"),
            mode: String(body.mode ?? "view"),
            createdAt: Date.now(),
            expiresAt: null,
            versionId: body.versionId ?? null,
          };
          independentShares.set(art.slug, [created, ...list]);
          return jsonResponse({ share: created });
        }
        return jsonResponse({ shares: list });
      }

      const shareDel = /^\/shares\/([^/]+)$/.exec(rest);
      if (shareDel && method === "DELETE") {
        const id = decodeURIComponent(shareDel[1]);
        independentShares.set(art.slug, (independentShares.get(art.slug) ?? []).filter(s => s.id !== id));
        return jsonResponse({ ok: true });
      }

      if (rest === "/connectors") {
        return jsonResponse({ declarationHash: "studio", connectors: connectorStatus.get(art.slug) ?? [] });
      }
      const conRun = /^\/connectors\/([^/]+)\/run$/.exec(rest);
      if (conRun && method === "POST") {
        const list = connectorStatus.get(art.slug) ?? [];
        const target = list.find(c => c.name === decodeURIComponent(conRun[1]));
        if (target) target.lastRunAt = Date.now();
        return jsonResponse({ ok: true, connectors: list });
      }

      // Comments
      if (rest === "/comments/permissions") {
        return jsonResponse({
          canRead: true,
          canComment: signedIn,
          canReply: signedIn,
          canResolve: signedIn,
          canReopen: signedIn,
          canModerate: signedIn,
          canReadAggregate: signedIn,
          canAssociateResult: signedIn,
          mode: "members",
          reason: null,
        });
      }

      if (rest === "/comments/unread") {
        const artThreads = threads.filter(t => t.siteSlug === art.slug);
        if (method === "POST") {
          const body = await readBody();
          if (Array.isArray(body.messageIds)) {
            for (const t of artThreads) if (t.messages.some(m => body.messageIds.includes(m.id))) t.unread = false;
          } else {
            for (const t of artThreads) t.unread = false;
          }
        }
        const unreadMessages = artThreads.filter(t => t.unread).map(t => ({
          id: t.messages[t.messages.length - 1].id,
          threadId: t.id,
          createdAt: t.updatedAt,
          authorUserId: t.messages[t.messages.length - 1].authorId,
        }));
        return jsonResponse({ messages: unreadMessages, hasMore: false, checkedAt: Date.now() });
      }

      if (rest === "/comments/overview") {
        const artThreads = threads.filter(t => t.siteSlug === art.slug);
        const open = artThreads.filter(t => t.status === "open");
        const resolved = artThreads.filter(t => t.status === "resolved");
        const overview: CommentOverview = {
          counts: { open: open.length, resolved: resolved.length },
          items: open.map(t => ({
            id: t.id,
            versionId: t.versionId,
            versionNumber: t.versionNumber,
            anchor: toThreadDetail(t).thread.anchor,
            root: {
              authorUserId: t.messages[0].authorId,
              authorDisplayName: t.messages[0].authorName,
              authorAvatarUrl: null,
              createdAt: t.messages[0].createdAt,
              content: { state: "visible", body: t.messages[0].body, format: "plain" },
            },
            replies: Math.max(0, t.messages.length - 1),
            answered: false,
            canAssociateResult: true,
          })),
        };
        return jsonResponse(overview);
      }

      if (rest === "/comments/participants") {
        return jsonResponse({
          participants: Object.values(USERS).map(u => ({ userId: u.id, displayName: u.displayName, email: u.email, avatarUrl: null })),
        });
      }

      if ((rest === "/comments" || rest === "/comments/aggregate") && method === "GET") {
        const statusFilter = url.searchParams.get("status");
        const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const artThreads = threads.filter(t => t.siteSlug === art.slug);
        let filtered = artThreads;
        if (statusFilter === "open" || statusFilter === "resolved") filtered = filtered.filter(t => t.status === statusFilter);
        if (q) filtered = filtered.filter(t => t.messages.some(m => m.body.toLowerCase().includes(q)));
        return jsonResponse({
          total: filtered.length,
          counts: { open: artThreads.filter(t => t.status === "open").length, resolved: artThreads.filter(t => t.status === "resolved").length },
          items: filtered.map(toThreadDetail),
          nextCursor: null,
        });
      }

      if (rest === "/comments" && method === "POST") {
        const body = await readBody();
        const user = currentUser() ?? USERS.maya;
        const tid = `thr_${Date.now().toString(36)}`;
        const mid = `msg_${Date.now().toString(36)}`;
        const now = Date.now();
        const created: MockCommentThread = {
          id: tid,
          siteSlug: art.slug,
          siteId: art.siteId,
          versionId: body.scope?.versionId ?? art.versions[0].id,
          versionNumber: art.versions[0].number,
          status: "open",
          createdAt: now,
          updatedAt: now,
          unread: false,
          anchor: body.anchor?.quote?.exact
            ? { kind: "text", schemaVersion: 1, filePath: body.anchor.filePath ?? "index.html", quote: body.anchor.quote.exact }
            : { kind: "document", schemaVersion: 1, filePath: body.anchor?.filePath ?? "index.html" },
          messages: [{
            id: mid,
            threadId: tid,
            authorId: user.id,
            authorName: user.displayName,
            authorTone: USERS.maya.tone,
            body: String(body.body || ""),
            createdAt: now,
            updatedAt: now,
            edited: false,
            reactions: [],
          }],
        };
        threads.unshift(created);
        return jsonResponse(toThreadDetail(created), 201);
      }

      const threadMatch = /^\/comments\/([^/]+)(\/.*)?$/.exec(rest);
      if (threadMatch) {
        const tid = decodeURIComponent(threadMatch[1]);
        const sub = threadMatch[2] ?? "";
        const thr = threads.find(t => t.id === tid);
        if (!thr) return jsonResponse({ error: "Thread not found" }, 404);

        if (sub === "" || sub === "/") return jsonResponse(toThreadDetail(thr));
        if (sub === "/status" && (method === "PATCH" || method === "POST")) {
          const body = await readBody();
          thr.status = body.status === "resolved" ? "resolved" : "open";
          thr.updatedAt = Date.now();
          return jsonResponse(toThreadDetail(thr));
        }
        if (sub === "/messages" && method === "POST") {
          const body = await readBody();
          const user = currentUser() ?? USERS.maya;
          const now = Date.now();
          const msg = {
            id: `msg_${Date.now().toString(36)}`,
            threadId: thr.id,
            authorId: user.id,
            authorName: user.displayName,
            authorTone: USERS.maya.tone,
            body: String(body.body || ""),
            createdAt: now,
            updatedAt: now,
            edited: false,
            reactions: [],
          };
          thr.messages.push(msg);
          thr.updatedAt = now;
          return jsonResponse(toThreadDetail(thr).messages.items.at(-1), 201);
        }
        const reactMatch = /^\/messages\/([^/]+)\/reactions$/.exec(sub);
        if (reactMatch && (method === "POST" || method === "PUT")) {
          const mid = decodeURIComponent(reactMatch[1]);
          const body = await readBody();
          const emoji = String(body.emoji || "👍");
          const msg = thr.messages.find(m => m.id === mid);
          if (msg) {
            const existing = msg.reactions.find(r => r.emoji === emoji);
            if (existing) {
              existing.reacted = !existing.reacted;
              existing.count += existing.reacted ? 1 : -1;
              if (existing.count <= 0) msg.reactions = msg.reactions.filter(r => r.emoji !== emoji);
            } else {
              msg.reactions.push({ emoji, count: 1, reacted: true });
            }
          }
          return jsonResponse({ reactions: msg?.reactions ?? [] });
        }
        const msgEdit = /^\/messages\/([^/]+)$/.exec(sub);
        if (msgEdit) {
          const mid = decodeURIComponent(msgEdit[1]);
          const msg = thr.messages.find(m => m.id === mid);
          if (method === "PATCH" && msg) {
            const body = await readBody();
            if (typeof body.body === "string") {
              msg.body = body.body;
              msg.edited = true;
              msg.updatedAt = Date.now();
            }
          } else if (method === "DELETE" && msg) {
            thr.messages = thr.messages.filter(m => m.id !== mid);
          }
          return jsonResponse({ ok: true });
        }
        if (sub === "/agent-context") {
          return jsonResponse({ schemaVersion: 1, thread: toThreadDetail(thr), capabilities: { canExportSource: true, canEditContent: true } });
        }
      }

      if (rest === "/events") {
        return new Response("", { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      if (rest === "/download") {
        return new Response("Reslope demo archive bytes", { status: 200, headers: { "content-type": "application/octet-stream" } });
      }
      if (rest === "/fork" && method === "POST") {
        const slug = `${art.slug}-copy`;
        const copy = { ...clone(art), siteId: `site_${slug}`, slug, title: `${art.title} (copy)`, updatedAt: Date.now() };
        artifacts.unshift(copy);
        return jsonResponse({ slug });
      }
    }

    // Authorization bindings (Share panel member add/change/remove)
    if (path === "/api/v1/authorization/bindings" && method === "POST") {
      const body = await readBody();
      const siteId = body.resource?.id ?? "site_q4_nav";
      const list = shareBindings.get(siteId) ?? [];
      const user = Object.values(USERS).find(u => u.id === body.subject?.id) ?? USERS.sam;
      const binding: ShareBinding = {
        id: `bnd_${Date.now().toString(36)}`,
        subject: body.subject,
        subjectName: user.displayName,
        roleId: body.roleId ?? "viewer",
        revision: 1,
        canEdit: true,
        person: { id: user.id, name: user.displayName, email: user.email, avatarUrl: null },
        access: { inheritedRole: null, opensMainLink: true },
      };
      shareBindings.set(siteId, [...list, binding]);
      return jsonResponse(binding);
    }
    const bndMatch = /^\/api\/v1\/authorization\/bindings\/([^/]+)$/.exec(path);
    if (bndMatch) {
      const bid = decodeURIComponent(bndMatch[1]);
      for (const [siteId, list] of shareBindings.entries()) {
        const found = list.find(b => b.id === bid);
        if (!found) continue;
        if (method === "DELETE") {
          shareBindings.set(siteId, list.filter(b => b.id !== bid));
          return jsonResponse({ ok: true });
        }
        if (method === "PATCH") {
          const body = await readBody();
          if (body.roleId) found.roleId = body.roleId;
          found.revision += 1;
          return jsonResponse(found);
        }
      }
    }

    return jsonResponse({ ok: true });
  };

  return {
    fetch: mockFetch,
    setServer(nextId: string) {
      serverId = nextId;
      localOwner = nextId === "srv_local";
    },
    setSignedIn(next: boolean) {
      signedIn = next;
    },
    getState() {
      return { serverId, signedIn, artifacts, folders };
    },
  };
}

import { INITIAL_THREADS } from "./fixtures";
function INITIAL_THREADS_FALLBACK() {
  return INITIAL_THREADS;
}
