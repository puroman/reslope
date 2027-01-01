import { useMemo, useReducer, useRef, useState } from "react";
import type { Copy } from "../../../apps/mobile/src/copies";
import type { Appearance, Artifact, CommentServer, Data, Folder, Hit, Layout, Library, Notice, NoticeTarget, Place, Recents, Version } from "../../../apps/mobile/src/data";
import type { Filter } from "../../../apps/mobile/src/filters";
import { templateCard } from "../../../apps/mobile/src/template-card";
import { router } from "./shims/expo-router";
import { INITIAL_ARTIFACTS, INITIAL_FOLDERS, INITIAL_NOTIFICATIONS, INITIAL_TEMPLATES, INITIAL_THREADS, SERVERS, USERS, type MockArtifact, type MockCommentThread } from "../shared/fixtures";
import { createMockReslopeApi } from "../shared/mock-api";
import type { CommentOverview, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}

const NO_PINS: Filter[] = [], pinListeners = new Set<() => void>();

export function useMockMobileData(initialTheme: "light" | "dark") {
  const [, bump] = useReducer(c => c + 1, 0);
  const api = useMemo(() => createMockReslopeApi({ serverId: "srv_studio", signedIn: true }), []);

  const stateRef = useRef({
    libraries: SERVERS.filter(s => !s.here).map<Library>(s => ({
      id: s.id,
      name: s.name,
      baseUrl: s.baseUrl,
      person: s.person,
      email: s.account,
      insecure: Boolean(s.insecure),
      expired: Boolean(s.expired),
    })),
    currentId: "srv_studio",
    artifacts: clone(INITIAL_ARTIFACTS) as MockArtifact[],
    folders: clone(INITIAL_FOLDERS),
    threads: clone(INITIAL_THREADS) as MockCommentThread[],
    notifications: clone(INITIAL_NOTIFICATIONS),
    copies: [
      {
        account: "srv_studio",
        slug: "q4-design-review",
        title: "Q4 Navigation & Sidebar Review",
        kind: "folder",
        version: "ver_q4_v3",
        number: 3,
        name: "copy_q4_v3",
        size: 428_400,
        savedAt: Date.now() - 3 * 3_600_000,
        cover: "v3",
      },
      {
        account: "srv_studio",
        slug: "launch-checklist-live",
        title: "Release 0.5 Launch Readiness",
        kind: "single",
        version: "ver_rel_v3",
        number: 3,
        name: "copy_rel_v3",
        size: 96_500,
        savedAt: Date.now() - 28 * 3_600_000,
        cover: "v4",
      },
    ] as unknown as Copy[],
    copyTurn: 1,
    copyListeners: new Set<() => void>(),
    pinnedCollections: new Map<string, Folder[]>([
      ["srv_studio", INITIAL_FOLDERS.filter(f => f.pinnedMobile).map(f => ({ id: f.id, name: f.name, count: INITIAL_ARTIFACTS.filter(a => a.folderId === f.id).length }))],
    ]),
    /** Filters in the sidebar. */
    filterPins: new Map<string, Filter[]>([["srv_studio", [{ part: "collab", tags: [] }, { tags: ["type:design-review"] }]]]),
    recents: new Map<string, { opened: Artifact[]; words: string[] }>([
      ["srv_studio", { opened: [], words: ["sidebar", "tokens", "drawer"] }],
    ]),
  });

  /** A layout for each view, and one for the others. */
  const [layout, setUsualLayout] = useState<Layout>("large"), [layouts, setLayouts] = useState<Record<string, Layout>>({});
  const setLayout = (next: Layout, view?: string) => view === undefined ? setUsualLayout(next) : setLayouts(before => ({ ...before, [view]: next }));
  const [appearance, setAppearanceState] = useState<Appearance>(initialTheme);
  const [offlineLimit, setOfflineLimit] = useState<number>(1024 ** 3);
  const [allowsHttp, setAllowsHttp] = useState(false);
  const [controlsPlace, setControlsPlace] = useState<Place>({ side: "right", height: 0.63 });

  const setAppearance = (next: Appearance) => {
    setAppearanceState(next);
    if (next === "light" || next === "dark") {
      document.documentElement.dataset.theme = next;
    }
  };

  const toMobileArtifact = (a: MockArtifact): Artifact => ({
    slug: a.slug,
    title: a.title,
    kind: a.kind,
    own: a.authorId === USERS.maya.id,
    inactive: Boolean(a.draft || a.retired),
    author: a.authorName,
    updatedAt: a.updatedAt,
    official: Boolean(a.officialVersionId),
    pinned: a.pinned,
    page: `/s/${encodeURIComponent(a.slug)}${a.officialVersionId ? `?version=${encodeURIComponent(a.officialVersionId)}` : ""}`,
    cover: a.thumbnailVersion,
    icon: a.iconVersion,
  });

  const toThreadDetail = (thr: MockCommentThread): CommentThreadDetail => {
    const messages = thr.messages.map((m, idx) => ({
      id: m.id,
      threadId: thr.id,
      revision: 1,
      createdAt: m.createdAt,
      isRoot: idx === 0,
      editedAt: m.edited ? m.updatedAt : null,
      authorUserId: m.authorId,
      authorDisplayName: m.authorName,
      authorAvatarUrl: null,
      content: { state: "visible" as const, body: m.body, format: "plain" as const },
      reactions: m.reactions.map(r => ({ ...r })),
    }));
    return {
      space: { id: `spc_${thr.siteId}_${thr.versionId}`, siteId: thr.siteId, versionId: thr.versionId, entry: { kind: "main" }, createdAt: thr.createdAt },
      thread: {
        id: thr.id,
        revision: 1,
        createdAt: thr.createdAt,
        updatedAt: thr.updatedAt,
        spaceId: `spc_${thr.siteId}_${thr.versionId}`,
        createdBy: thr.messages[0]?.authorId ?? USERS.maya.id,
        anchor: { kind: "document", schemaVersion: 1, filePath: thr.anchor.filePath },
        context: { schemaVersion: 1, excerpt: thr.anchor.quote ?? null, originalFilePath: thr.anchor.filePath, rendition: null, assetIds: [] },
        resolution: thr.status === "resolved"
          ? { status: "resolved", resolvedBy: USERS.maya.id, resolvedByDisplayName: USERS.maya.displayName, resolvedAt: thr.updatedAt }
          : { status: "open" },
      },
      messages: { total: messages.length, items: messages, nextCursor: null },
      originalVersion: { number: thr.versionNumber, preview: { entry: "index.html", packagePaths: false } },
      permissions: {
        canReply: true,
        canAssociateResult: true,
        canResolve: true,
        canReopen: true,
        messages: Object.fromEntries(messages.map(m => [m.id, { canEdit: m.authorUserId === USERS.maya.id, canDelete: m.authorUserId === USERS.maya.id }])),
      },
    };
  };

  const s = stateRef.current;
  const current = s.libraries.find(l => l.id === s.currentId) ?? s.libraries[0];

  const data: Data = {
    accounts: { libraries: s.libraries, current },
    readAccounts: () => bump(),
    closeLeft: () => bump(),
    openLibrary: (id: string) => {
      s.currentId = id;
      api.setServer(id);
      bump();
    },
    serverRelease: async () => "0.5.0",
    checkServer: async (address: string) => {
      const clean = address.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
      if (!clean || !clean.includes(".")) return { problem: "invalid", address };
      return { found: { baseUrl: `https://${clean}`, name: clean.split(".")[0].replace(/^\w/, c => c.toUpperCase()) + " Reslope", allowInsecureHttp: false } };
    },
    signIn: (server, again) => ({
      async open() {
        if (again) {
          const lib = s.libraries.find(l => l.id === again);
          if (lib) lib.expired = false;
          s.currentId = again;
        } else {
          const id = `srv_${Date.now().toString(36)}`;
          s.libraries = [...s.libraries, { id, name: server.name, baseUrl: server.baseUrl, person: "Maya Chen", email: "maya@studio.test", insecure: server.allowInsecureHttp, expired: false }];
          s.currentId = id;
        }
        bump();
        return { ok: true };
      },
      cancel() {},
    }),
    signOut: async (id: string) => {
      s.libraries = s.libraries.filter(l => l.id !== id);
      if (s.currentId === id) s.currentId = s.libraries[0]?.id ?? "";
      bump();
      return true;
    },
    readArtifacts: async (library, _page, _signal, where) => {
      let list = s.artifacts.filter(a => a.serverIds.includes(library.id) && !a.retired);
      if (where?.folder) list = list.filter(a => a.folderId === where.folder);
      if (where?.q) {
        const needle = where.q.toLowerCase();
        list = list.filter(a => (a.title + " " + a.description + " " + a.tags.join(" ")).toLowerCase().includes(needle));
      }
      // Filters.
      const { part, tags = [] } = (where ?? {}) as { part?: string; tags?: string[] };
      const all = [...new Set([...list, ...(where?.folder ? [] : s.folders)].flatMap(a => a.tags ?? []))].sort();
      if (part === "public") list = list.filter(a => a.visibility === "public");
      else if (part) list = list.filter(a => (a.authorId === "usr_maya") === (part === "owned"));
      list = list.filter(a => tags.every(tag => a.tags.includes(tag)));
      const items = list.map(toMobileArtifact);
      const pinned = where?.folder || where?.q || part || tags.length ? [] : items.filter(a => a.pinned);
      return { ok: true, pinned, items, more: false, tags: all };
    },
    search: async (library, word) => {
      const wanted = word.trim().toLowerCase(), all = s.artifacts.filter(a => a.serverIds.includes(library.id));
      const found: { time: number; hit: Hit }[] = [
        ...all.filter(a => (a.title + " " + a.description + " " + a.tags.join(" ")).toLowerCase().includes(wanted)).map(a => ({ time: a.updatedAt, hit: { kind: "artifact" as const, artifact: toMobileArtifact(a) } })),
        ...s.folders.filter(f => f.name.toLowerCase().includes(wanted)).map(({ id, name, tags, createdAt }) => {
          const inside = all.filter(a => a.folderId === id);
          return { time: Math.max(createdAt, ...inside.map(a => a.updatedAt)), hit: { kind: "collection" as const, folder: { id, name, tags, count: inside.length } } };
        }),
        ...INITIAL_TEMPLATES.flatMap(item => {
          const template = `${item.title} ${item.description}`.toLowerCase().includes(wanted) && templateCard(item, "tnt_studio");
          return template ? [{ time: 0, hit: { kind: "template" as const, template } }] : [];
        }),
      ];
      return { ok: true, pinned: [], more: false, items: found.sort((a, b) => b.time - a.time).map(({ hit }) => hit) };
    },
    changeFolder: async (_library, id, changes) => {
      if (!s.folders.some(f => f.id === id)) return "missing";
      s.folders = s.folders.map(f => f.id === id ? { ...f, ...changes } : f);
      bump();
      return undefined;
    },
    readFolders: async (library) => {
      const arts = s.artifacts.filter(a => a.serverIds.includes(library.id));
      const items: Folder[] = s.folders.map(f => ({ id: f.id, name: f.name, tags: f.tags, count: arts.filter(a => a.folderId === f.id).length }));
      return { ok: true, pinned: [], items, more: false };
    },
    readPiles: async (library) => new Map(s.folders.map(({ id }) =>
      [id, s.artifacts.filter(a => a.folderId === id && a.serverIds.includes(library.id) && !a.retired).slice(0, 3).map(toMobileArtifact)])),
    readNotices: async (library) => {
      if (library.id !== "srv_studio") return { ok: true, items: [] };
      const items: Notice[] = s.notifications.map(n => ({
        id: n.id,
        createdAt: n.createdAt,
        read: n.read,
        mentioned: n.mentioned,
        author: n.authorName,
        agent: n.agent,
        excerpt: n.excerpt,
        title: n.title,
      }));
      return { ok: true, items };
    },
    readNoticeTarget: async (_library, id) => {
      const n = s.notifications.find(x => x.id === id);
      if (!n) return { ok: false, reason: "missing" };
      n.read = true;
      bump();
      const target: NoticeTarget = { slug: n.slug, title: n.title, version: n.versionId, thread: n.threadId, message: n.messageId };
      return { ok: true, target };
    },
    readNotice: async (_library, what) => {
      if ("id" in what) {
        const n = s.notifications.find(x => x.id === what.id);
        if (n) n.read = true;
      } else {
        for (const n of s.notifications) if (n.createdAt <= what.through) n.read = true;
      }
      bump();
      return true;
    },
    hasUnread: async (library) => library.id === "srv_studio" && s.notifications.some(n => !n.read),
    setPinned: async (_library, artifact, pinned) => {
      const found = s.artifacts.find(a => a.slug === artifact.slug);
      if (found) found.pinned = pinned;
      bump();
      return true;
    },
    keptCover: (_library, artifact) => `file:///previews/${encodeURIComponent(artifact.slug)}/thumb.svg`,
    loadCover: async (_library, artifact) => `file:///previews/${encodeURIComponent(artifact.slug)}/thumb.svg`,
    keptIcon: (_library, artifact) => (artifact.icon ? `file:///previews/${encodeURIComponent(artifact.slug)}/icon.svg` : undefined),
    loadIcon: async (_library, artifact) => (artifact.icon ? `file:///previews/${encodeURIComponent(artifact.slug)}/icon.svg` : undefined),
    keepIcons() {},
    recents: (library): Recents => {
      const rec = s.recents.get(library.id) ?? { opened: s.artifacts.slice(0, 3).map(toMobileArtifact), words: ["sidebar", "tokens"] };
      return rec;
    },
    rememberOpened: (library, artifact) => {
      const rec = s.recents.get(library.id) ?? { opened: [], words: [] };
      rec.opened = [artifact, ...rec.opened.filter(a => a.slug !== artifact.slug)].slice(0, 8);
      s.recents.set(library.id, rec);
    },
    rememberWord: (library, word) => {
      const rec = s.recents.get(library.id) ?? { opened: [], words: [] };
      rec.words = [word, ...rec.words.filter(w => w !== word)].slice(0, 6);
      s.recents.set(library.id, rec);
    },
    openArtifact: (artifact) => {
      router.navigate({
        pathname: "/artifact/[slug]",
        params: { slug: artifact.slug, title: artifact.title, kind: artifact.kind },
      });
    },
    collectionPins: (library, next) => {
      if (next) {
        s.pinnedCollections.set(library.id, next);
        bump();
      }
      return s.pinnedCollections.get(library.id) ?? [];
    },
    filterPins: {
      of: (library: Pick<Library, "id">) => s.filterPins.get(library.id) ?? NO_PINS,
      set: (library: Pick<Library, "id">, next: Filter[]) => { s.filterPins.set(library.id, next); for (const listener of pinListeners) listener(); },
      subscribe: (listener: () => void) => { pinListeners.add(listener); return () => { pinListeners.delete(listener); }; },
    },
    openLinked: (_library, artifact, version) => {
      router.push({ pathname: "/artifact/[slug]", params: { slug: artifact.slug, title: artifact.title, kind: artifact.kind ?? "single", ...(version ? { version } : {}) } });
    },
    previewAddress: async (library, slug, _signal, known) => {
      const art = s.artifacts.find(a => a.slug === slug);
      if (!art) return { ok: false, reason: "missing" };
      const ver = art.versions.find(v => v.id === known.version) ?? art.versions[0];
      return {
        ok: true,
        address: {
          url: `${library.baseUrl}/api/preview/${encodeURIComponent(slug)}/`,
          versionId: ver.id,
          binding: known.binding ?? `bnd_${slug}`,
          expiresAt: Date.now() + 30 * 60_000,
          uses: [],
        },
      };
    },
    findFile: async () => true,
    copies: {
      subscribe: (listener) => {
        s.copyListeners.add(listener);
        return () => { s.copyListeners.delete(listener); };
      },
      turn: () => s.copyTurn,
      find: async (library, slug) => s.copies.find((c: any) => c.account === library.id && c.slug === slug),
      pins: async () => [],
      prepare: async () => {},
      all: async (library) => s.copies.filter((c: any) => c.account === library.id),
      count: (account) => s.copies.filter((c: any) => c.account === account).length,
      used: () => s.copies.reduce((sum, c: any) => sum + (c.size ?? 0), 0),
      outdated: (copy: any) => {
        const art = s.artifacts.find(a => a.slug === copy.slug);
        return Boolean(art && art.versions[0].id !== copy.version);
      },
      open: (copy: any) => ({ path: `/api/preview/${encodeURIComponent(copy.slug)}/`, folder: copy.slug, kept: copy.name, server: "https://studio.reslope.test" }),
      keep: (async (library: Library, art: any, versionId?: string) => {
        const full = s.artifacts.find(a => a.slug === art.slug);
        const ver = full?.versions.find(v => v.id === versionId) ?? full?.versions[0];
        const next: any = {
          account: library.id,
          slug: art.slug,
          title: art.title,
          kind: art.kind ?? "single",
          version: ver?.id ?? "v1",
          number: ver?.number ?? 1,
          name: `copy_${art.slug}_${ver?.number ?? 1}`,
          size: ver?.byteSize ?? 120_000,
          savedAt: Date.now(),
          cover: full?.thumbnailVersion,
        };
        s.copies = [next, ...s.copies.filter((c: any) => !(c.account === library.id && c.slug === art.slug))];
        s.copyTurn += 1;
        for (const fn of s.copyListeners) fn();
        return { ok: true, number: next.number };
      }) as any,
      making: () => undefined,
      stop() {},
      remove: (copy: any) => {
        s.copies = s.copies.filter((c: any) => !(c.account === copy.account && c.slug === copy.slug));
        s.copyTurn += 1;
        for (const fn of s.copyListeners) fn();
      },
    },
    isGone: async () => false,
    sendFor: () => api.fetch as any,
    readVersions: async (_library, slug) => {
      const art = s.artifacts.find(a => a.slug === slug);
      if (!art) return { ok: false, reason: "missing" };
      const versions: Version[] = art.versions.map((v, i) => ({
        id: v.id,
        number: v.number,
        current: i === 0,
        official: v.id === art.officialVersionId,
        createdAt: v.createdAt,
        own: v.authorId === USERS.maya.id,
        author: v.authorName,
      }));
      return { ok: true, versions };
    },
    readDetails: async (_library, slug) => {
      const art = s.artifacts.find(a => a.slug === slug);
      if (!art) return undefined;
      return {
        audience: art.audience === "team" ? "tenant" : art.audience === "signed_in" ? "login" : art.audience === "link" ? "anyone" : art.audience,
        card: toMobileArtifact(art),
      };
    },
    commentServer: (_library, slug): CommentServer => {
      const art = s.artifacts.find(a => a.slug === slug) ?? s.artifacts[0];
      let drafts: any[] = [];
      return {
        who: async () => ({ siteId: art.siteId, userId: USERS.maya.id, filePath: "index.html" }),
        access: async () => ({ userId: USERS.maya.id, canRead: true, canComment: true, canResolve: true, canModerate: true, mode: "members", canAssociateResult: true } as any),
        list: async (filter: any) => {
          let list = s.threads.filter(t => t.siteSlug === art.slug);
          if (filter?.status) list = list.filter(t => t.status === filter.status);
          if (filter?.q) {
            const q = String(filter.q).toLowerCase();
            list = list.filter(t => t.messages.some(m => m.body.toLowerCase().includes(q)));
          }
          return {
            total: list.length,
            counts: { open: s.threads.filter(t => t.siteSlug === art.slug && t.status === "open").length, resolved: s.threads.filter(t => t.siteSlug === art.slug && t.status === "resolved").length },
            items: list.map(toThreadDetail),
            nextCursor: null,
          };
        },
        thread: async (threadId: string) => {
          const thr = s.threads.find(t => t.id === threadId) ?? s.threads[0];
          return toThreadDetail(thr);
        },
        replies: async (threadId: string) => {
          const { messages, permissions } = toThreadDetail(s.threads.find(t => t.id === threadId) ?? s.threads[0]);
          return { ...messages, permissions: permissions.messages };
        },
        unread: async () => {
          const unread = s.threads.filter(t => t.siteSlug === art.slug && t.unread);
          return {
            messages: unread.map(t => ({ id: t.messages[t.messages.length - 1].id, threadId: t.id, createdAt: t.updatedAt, authorUserId: t.messages[t.messages.length - 1].authorId })),
            hasMore: false,
            since: 0,
            snapshotAt: Date.now(),
          };
        },
        overview: async (): Promise<CommentOverview> => {
          const all = s.threads.filter(t => t.siteSlug === art.slug);
          const open = all.filter(t => t.status === "open");
          return {
            counts: { open: open.length, resolved: all.length - open.length },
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
        },
        markRead: async () => {
          for (const t of s.threads) if (t.siteSlug === art.slug) t.unread = false;
          return { messages: [], hasMore: false, since: 0, snapshotAt: Date.now() };
        },
        create: async (target, text) => {
          const now = Date.now();
          const tid = `thr_${now.toString(36)}`;
          const created: MockCommentThread = {
            id: tid,
            siteSlug: art.slug,
            siteId: art.siteId,
            versionId: target.scope.versionId,
            versionNumber: art.versions[0].number,
            status: "open",
            createdAt: now,
            updatedAt: now,
            unread: false,
            anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" },
            messages: [{ id: `msg_${now.toString(36)}`, threadId: tid, authorId: USERS.maya.id, authorName: USERS.maya.displayName, authorTone: USERS.maya.tone, body: text.body, createdAt: now, updatedAt: now, edited: false, reactions: [] }],
          };
          s.threads.unshift(created);
          return toThreadDetail(created);
        },
        send: async (target: any, text) => {
          const now = Date.now();
          const thr = s.threads.find(t => t.id === target.threadId);
          if (thr) {
            if (target.kind === "edit") {
              const msg = thr.messages.find(m => m.id === target.messageId);
              if (msg) { msg.body = text.body; msg.edited = true; msg.updatedAt = now; }
            } else {
              thr.messages.push({ id: `msg_${now.toString(36)}`, threadId: thr.id, authorId: USERS.maya.id, authorName: USERS.maya.displayName, authorTone: USERS.maya.tone, body: text.body, createdAt: now, updatedAt: now, edited: false, reactions: [] });
              thr.updatedAt = now;
            }
          }
          return toThreadDetail(thr ?? s.threads[0]).messages.items.at(-1)!;
        },
        setStatus: async (row, status) => {
          const thr = s.threads.find(t => t.id === row.thread.id);
          if (thr) { thr.status = status; thr.updatedAt = Date.now(); }
          return toThreadDetail(thr ?? s.threads[0]).thread;
        },
        remove: async (row, message) => {
          const thr = s.threads.find(t => t.id === row.thread.id);
          if (thr) thr.messages = thr.messages.filter(m => m.id !== message.id);
        },
        react: async (threadId: string, messageId: string, emoji: string) => {
          const thr = s.threads.find(t => t.id === threadId);
          const msg = thr?.messages.find(m => m.id === messageId);
          if (msg) {
            const ex = msg.reactions.find(r => r.emoji === emoji);
            if (ex) { ex.reacted = !ex.reacted; ex.count += ex.reacted ? 1 : -1; if (ex.count <= 0) msg.reactions = msg.reactions.filter(r => r.emoji !== emoji); }
            else msg.reactions.push({ emoji, count: 1, reacted: true });
          }
          return (msg?.reactions ?? []) as any;
        },
        likes: {
          read: async () => ({ count: art.likes.count, liked: art.likes.liked, latest: [] }),
          save: async (liked: boolean) => {
            if (liked !== art.likes.liked) { art.likes.liked = liked; art.likes.count += liked ? 1 : -1; }
            return { count: art.likes.count, liked: art.likes.liked, latest: [] };
          },
        } as any,
        people: async (_scope, word) =>
          Object.values(USERS)
            .filter(u => u.displayName.toLowerCase().includes(word.toLowerCase()))
            .map(u => ({ userId: u.id, label: u.displayName })),
        drafts: () => ({
          read: () => drafts,
          write: next => { drafts = next; },
        }),
        picture: async () => undefined,
        upload: async () => { throw new Error("Unsupported in preview"); },
        forget: async () => {},
      };
    },
    openInBrowser: (baseUrl, page = "") => {
      window.parent?.postMessage({ type: "site:toast", text: `Open in browser: ${baseUrl}${page}` }, "*");
    },
    openLink: async (address) => {
      window.parent?.postMessage({ type: "site:toast", text: `In-app browser: ${address}` }, "*");
    },
    beginSave: () => ({ add() {}, keep: async () => {}, drop() {} } as any),
    loadFile: (async () => ({ ok: false, reason: "problem" })) as any,
    publish: (async () => ({ kind: "failed", reason: "problem" })) as any,
    arrange: (async () => ({ ok: true })) as any,
    share: (title, address) => {
      window.parent?.postMessage({ type: "site:toast", text: `Share sheet · ${title} (${address})` }, "*");
    },
    appUpdate: { ready: false },
    restart() {},
    enterPasscode: async () => "wrong",
    isUnlocked: () => false,
    layout,
    layouts,
    setLayout,
    appearance,
    setAppearance,
    offlineLimit,
    setOfflineLimit,
    controlsPlace,
    setControlsPlace,
    allowsHttp,
    setAllowsHttp,
  };

  return { data, setAppearance, setLayout, openLibrary: data.openLibrary };
}
