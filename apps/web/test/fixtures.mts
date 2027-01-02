import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, request as forward, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseDirectoryPageSize, type FeedEntry, type FeedSite } from "@reslope/contracts/directory";
import { settingsBody } from "./fixtures-settings.mts";

type SiteKind = "single" | "folder" | "document";
type Access = "private" | "team" | "signed_in" | "public" | "passcode";
interface Participant { name: string; role: string; tone: number }
interface ListedSite { slug: string; title: string; kind: string; tags: string[]; updatedAt: number }
interface DesignSite extends ListedSite {
  kind: SiteKind;
  relationship: string;
  access: Access;
  folderId?: string;
  versionCount: number;
  participants: Participant[];
  pinned: boolean;
  description?: string;
  authorName: string;
  createdAt: number;
  visibility: string;
  officialVersionId?: string;
  officialVersionNumber?: number;
  thumbnailVersion?: string;
}
type DesignRow = [string, string, SiteKind, string, Access, string | undefined, number, string[], Participant[], boolean?];
interface SharePerson { id: string; name: string; email: string; avatarUrl: null }
interface ShareBinding {
  id: string; subject: { type: string; id: string }; subjectName: string; roleId: string; revision: number; person: SharePerson;
}
interface MainShare {
  policy: { audience: string; comments: boolean };
  revision: number; source: string; sourceId: null; sourceName: null; pending: boolean; links: number; canStop: boolean;
  follow: null; organization: { name: string; canSelect: boolean }; passcode?: string | null;
}
interface RecordedRequest {
  method?: string; path: string; search: string; cookie?: string; protocol?: string | string[]; authorization?: string;
  realIp?: string | string[]; forwardedFor?: string | string[]; forwardedHost?: string | string[]; origin?: string;
}
type PreviewAnswer = (head: boolean) => { status?: number; body?: string; wait?: number | Promise<void> };
interface WebOptions { basePath?: string; publicUrl?: string; indexing?: string; hsts?: string; redirectHosts?: string; env?: Record<string, string> }

const fixtureTags = ["project:alpha", "format:report"];
const memberSites = Array.from({ length: 13 }, (_, index) => ({
  slug: index === 0 ? "team-a" : `team-${index + 1}`,
  title: index === 0 ? "Team planning notes" : `Planning notes ${index + 1}`,
  description: "A sample team document.",
  kind: "document",
  createdAt: 1,
  updatedAt: 1000 - index,
  tags: fixtureTags,
  authorName: "Sample author",
  relationship: index === 12 ? "shared" : "owned",
  pinned: index === 0,
  visibility: "private",
}));
const publicSites = [{
  slug: "public-a", title: "Public field guide", description: "A sample guide.",
  kind: "single", createdAt: 1, updatedAt: 1, tags: [],
}];

const designFolders = [{ id: "design", name: "Design reviews", createdAt: 1 }, { id: "agents", name: "Agent reports", createdAt: 2 }, { id: "launch", name: "Launch", createdAt: 3 }];
const people = { sam: { name: "Sam Kim", role: "author", tone: 3 }, jae: { name: "Jae Lee", role: "committer", tone: 1 }, ana: { name: "Ana Ruiz", role: "commenter", tone: 4 }, claude: { name: "Claude", role: "author", tone: 2 } };
const designSites: DesignSite[] = ([
  ["q3", "Q3 pricing review", "single", "owned", "team", "design", 4, ["project:alpha", "type:report"], [people.sam, people.jae], true],
  ["onb", "Onboarding flow v2", "folder", "shared", "public", "design", 7, ["project:alpha"], [people.jae, people.ana]],
  ["churn", "Agent run · churn analysis", "single", "shared", "private", "agents", 1, ["type:report"], [people.claude]],
  ["tokens", "Design tokens audit", "document", "owned", "team", "design", 3, ["type:report"], [people.sam]],
  ["launch", "Launch checklist", "document", "shared", "signed_in", "launch", 12, ["project:alpha"], [people.ana, people.sam], true],
  ["macros", "Support macros", "single", "owned", "private", undefined, 2, [], [people.sam]],
  ["rev", "Revenue dashboard", "folder", "shared", "team", "agents", 31, ["type:report"], [people.claude, people.jae]],
  ["pp", "Pricing page prototype", "folder", "shared", "passcode", "launch", 5, [], [people.jae]],
  ["deck", "Board update · November", "document", "owned", "private", undefined, 1, [], [people.sam]],
  ["res", "User research synthesis", "document", "shared", "team", "design", 2, ["type:report"], [people.ana]],
] as DesignRow[]).map(([slug, title, kind, relationship, access, folderId, versionCount, tags, participants, pinned], index) => ({
  slug, title, kind, relationship, access, folderId, versionCount, tags, participants, pinned: Boolean(pinned),
  description: index % 3 === 0 ? "A short note on what this artifact covers." : undefined,
  authorName: relationship === "owned" ? "Sam Kim" : participants[0].name, createdAt: 1, updatedAt: Date.now() - (index + 1) * 5 * 3600_000,
  visibility: access === "public" ? "public" : "private", officialVersionId: index % 2 ? undefined : "v-" + slug, officialVersionNumber: index % 2 ? undefined : Math.max(1, versionCount - 1),
}));
const extraTitles = ["Roadmap draft", "Sprint retro notes", "Customer interview synthesis", "Billing migration plan", "Incident review · Nov 14", "Hiring scorecard", "Brand voice guide", "API changelog", "Support dashboard", "Onboarding checklist", "Pricing experiments", "Security questionnaire", "Partner brief", "Metrics glossary", "Quarterly OKRs", "Accessibility audit"];
extraTitles.forEach((title, i) => {
  const n = i + 11;
  const access = (["private", "team", "signed_in", "public"] as const)[i % 4];
  const relationship = i % 3 === 0 ? "owned" : "shared";
  designSites.push({
    slug: "extra-" + n, title, kind: (["single", "folder", "document"] as const)[i % 3], relationship, access,
    folderId: [undefined, "design", "agents", "launch"][i % 4], versionCount: 1 + (i % 6), tags: i % 2 ? ["type:report"] : ["project:alpha"],
    participants: [people.sam, people.jae].slice(0, 1 + (i % 2)), pinned: false,
    description: i % 4 === 0 ? "A short note on what this artifact covers." : undefined,
    authorName: relationship === "owned" ? "Sam Kim" : "Jae Lee", createdAt: 1, updatedAt: Date.now() - (n + 1) * 5 * 3600_000,
    visibility: access === "public" ? "public" : "private", officialVersionId: undefined, officialVersionNumber: undefined,
  });
});
for (const site of designSites) if (site.kind !== "document") site.thumbnailVersion = "t" + site.slug;
const exploreSites = Array.from({ length: 14 }, (_, i) => ({
  slug: "pub-" + (i + 1), title: ["Public field guide", "Open roadmap", "Style guide", "Release notes", "Research digest", "Pattern library", "Status page", "Team handbook", "Brand assets", "Data dictionary", "Design principles", "Changelog", "FAQ", "Glossary"][i],
  kind: ["single", "folder", "single", "document"][i % 4], createdAt: 1, updatedAt: Date.now() - (i + 1) * 3600_000, tags: [],
  ...(i % 4 === 3 ? {} : { thumbnailVersion: "tpub-" + i }),
}));
const hash = (text: string) => [...text].reduce((total, char) => (total * 31 + char.charCodeAt(0)) >>> 0, 7);
const thumbnailCache = new Map<string, Buffer>();
async function fixtureThumbnail(slug: string) {
  if (thumbnailCache.has(slug)) return thumbnailCache.get(slug);
  const { default: sharp } = await import("sharp");
  const h = hash(slug);
  const [width, height] = [[1280, 800], [1280, 720], [1280, 960], [1280, 640], [1000, 800]][h % 5];
  const hue = h % 360;
  const bars = Array.from({ length: 6 }, (_, i) => `<rect x="${80 + (i % 2) * 40}" y="${220 + i * 70}" width="${width - 300 - ((h >> i) % 5) * 90}" height="26" rx="13" fill="hsl(${hue} 20% ${i ? 82 : 66}%)"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="hsl(${hue} 35% 96%)"/><rect x="80" y="80" width="${width / 2}" height="56" rx="12" fill="hsl(${hue} 55% 58%)"/>${bars}</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  thumbnailCache.set(slug, png);
  return png;
}
const feedDelay = () => new Promise(resolve => setTimeout(resolve, Number(process.env.FIXTURE_DELAY ?? 0)));

const designPermissions = Object.fromEntries(designSites.map(site => [site.slug, {
  canEditContent: site.relationship === "owned", canRename: site.relationship === "owned", canRollback: site.relationship === "owned",
  canManageSharing: site.relationship === "owned", canManageGrants: site.relationship === "owned", canDelete: site.relationship === "owned",
  canReadSource: true, reason: null, needsLogin: false,
}]));

/** Artifacts and collections, newest first, counted and paged together. */
function mixedPage(sites: DesignSite[], { page, pageSize }: { page: number; pageSize: number }) {
  const newest = [...sites].sort((a, b) => b.updatedAt - a.updatedAt), all = newest.flatMap((site): FeedEntry[] => {
    const folder = designFolders.find(({ id }) => id === site.folderId), inside = newest.filter(({ folderId }) => folder && folderId === folder.id);
    if (!folder) return [{ kind: "artifact", slug: site.slug }];
    return inside[0] !== site ? [] : [{ kind: "collection", id: folder.id, name: folder.name, count: inside.length, updatedAt: site.updatedAt, previews: inside.slice(0, 3) as unknown as FeedSite[] }];
  });
  const entries = all.slice(page * pageSize, (page + 1) * pageSize), alone = entries.flatMap(entry => entry.kind === "artifact" ? entry.slug : []);
  return { entries, total: all.length, nextCursor: null, sites: newest.filter(({ slug }) => alone.includes(slug)) };
}

/** A person with this many collections. The oldest artifact is alone in the fourth, and all after that are empty. */
function withCollections<Feed extends { folders: { folders: typeof designFolders; assign: Record<string, string | undefined> } }>(feed: Feed, count: number, asked: boolean, pageSize: number) {
  const oldest = designSites.reduce((found, site) => site.updatedAt < found.updatedAt ? site : found);
  const folders = [...designFolders, ...Array.from({ length: count - 3 }, (_, i) => ({ id: "shelf-" + i, name: i ? "Shelf " + i : "Archive", createdAt: 4 + i }))];
  const assign = { ...feed.folders.assign, [oldest.slug]: "shelf-0" };
  const all = folders.map(({ id, name, createdAt }) => {
    const inside = designSites.filter(({ slug }) => assign[slug] === id).sort((a, b) => b.updatedAt - a.updatedAt);
    return { kind: "collection" as const, id, name, count: inside.length, updatedAt: inside[0]?.updatedAt ?? createdAt, previews: inside.slice(0, 3) as unknown as FeedSite[] };
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const counts = { all: designSites.length, unfiled: 0, byId: Object.fromEntries(all.map(({ id, count }) => [id, count])) };
  return { ...feed, folders: { folders, assign }, counts, ...(asked && { sites: [], entries: all.slice(0, pageSize), total: all.length, nextCursor: null }) };
}

/** What a search finds, in one list. */
function searchPage(sites: DesignSite[], q: string) {
  const has = (text: string) => text.toLowerCase().includes(q.toLowerCase()), found = sites.filter(({ title }) => has(title));
  const collections = designFolders.filter(({ name }) => has(name)).map((folder): FeedEntry => {
    const inside = sites.filter(({ folderId }) => folderId === folder.id);
    return { kind: "collection", id: folder.id, name: folder.name, count: inside.length, updatedAt: 1, previews: inside.slice(0, 3) as unknown as FeedSite[] };
  });
  const entries: FeedEntry[] = [...collections, ...found.map(({ slug }) => ({ kind: "artifact" as const, slug })), { kind: "template", template: launchTemplate, workspaceId: "team" }];
  return { entries, total: entries.length, nextCursor: null, sites: found };
}
export const launchTemplate = { id: "builtin-launch", scope: "builtin", title: "Launch plan", description: "Coordinate a release.", kind: "single",
  aliases: [], capabilities: [], matches: ["launch"], canManage: false, versionId: "v1" } as unknown as Extract<FeedEntry, { kind: "template" }>["template"];

function designFeed(url: URL, mixed: boolean, search: boolean) {
  const wanted = url.searchParams.get("scope") ?? "feed", scope = ["pinned", "owned", "collab", "public"].includes(wanted) ? wanted : "feed";
  const folder = url.searchParams.get("folder") ?? "all";
  const sharing = url.searchParams.get("sharing") ?? "all";
  const inScope = (site: DesignSite) => scope === "feed" || (scope === "owned" && site.relationship === "owned") ||
    (scope === "collab" && site.relationship === "shared") || (scope === "pinned" && site.pinned) || (scope === "public" && site.visibility === "public");
  const scoped = designSites.filter(inScope);
  const inFolder = (site: DesignSite) => folder === "all" || (folder === "unfiled" ? !site.folderId : site.folderId === folder);
  const sites = scoped.filter(site => inFolder(site) && (sharing === "all" || (sharing === "private" ? site.access === "private" : site.access !== "private")));
  const listing = directory(sites, url);
  const kindCounts = { single: 0, folder: 0, document: 0 };
  for (const site of scoped.filter(inFolder)) kindCounts[site.kind]++;
  const tagCounts: Record<string, number> = {};
  for (const site of scoped) for (const tag of site.tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
  const owned = designSites.filter(site => site.relationship === "owned");
  return {
    ...listing, ...(mixed && url.searchParams.get("entries") === "mixed" && mixedPage(sites, listing.query)),
    ...(search && url.searchParams.get("entries") === "search" && searchPage(designSites, listing.query.q)), kindCounts,
    query: { ...listing.query, scope, folder, sharing },
    viewer: { userId: "synthetic-private-user-id", displayName: "Sam Kim", guest: false },
    folders: { folders: designFolders, assign: Object.fromEntries(designSites.filter(site => site.folderId).map(site => [site.slug, site.folderId])) },
    counts: { all: scoped.length, unfiled: scoped.filter(site => !site.folderId).length, byId: Object.fromEntries(designFolders.map(f => [f.id, scoped.filter(site => site.folderId === f.id).length])) },
    scopeCounts: { all: designSites.length, pinned: designSites.filter(site => site.pinned).length, owned: owned.length, shared: designSites.length - owned.length },
    sharingCounts: { all: owned.length, private: owned.filter(site => site.access === "private").length, shared: owned.filter(site => site.access !== "private").length },
    pinnedSites: designSites.filter(site => site.pinned), permissions: designPermissions,
    cards: Object.fromEntries(designSites.map(site => [site.slug, {
      audience: { private: "private", team: "tenant", signed_in: "login", public: "public", passcode: "passcode" }[site.access],
      participants: site.participants, versionCount: site.versionCount,
      officialVersionId: site.officialVersionId ?? null, officialVersionNumber: site.officialVersionNumber ?? null,
    }])),
    tagCounts: Object.entries(tagCounts).map(([tag, count]) => ({ tag, count })),
    tagGroups: [{ name: "project", label: "Project" }, { name: "type", label: "Type" }],
  };
}

function directory(sites: ListedSite[], url: URL) {
  const query = {
    page: Number(url.searchParams.get("page") ?? 0),
    pageSize: parseDirectoryPageSize(url.searchParams.get("pageSize")),
    q: url.searchParams.get("q") ?? "",
    sort: url.searchParams.get("sort") ?? "updated",
    kind: url.searchParams.get("kind") ?? "all",
    tags: url.searchParams.getAll("tag"),
    includeDrafts: url.searchParams.has("include_drafts"), includeRetired: url.searchParams.has("include_retired"),
    scope: "public",
  };
  const filtered = sites.filter(site => site.title.toLowerCase().includes(query.q.toLowerCase()) &&
    (query.kind === "all" || query.kind === site.kind) && query.tags.every(tag => site.tags.includes(tag)));
  if (query.sort === "title") filtered.sort((left, right) => left.title.localeCompare(right.title));
  query.page = Math.min(query.page, Math.max(0, Math.ceil(filtered.length / query.pageSize) - 1));
  const start = query.page * query.pageSize;
  return {
    sites: filtered.slice(start, start + query.pageSize),
    total: filtered.length,
    query,
    kindCounts: { single: 0, folder: 0, document: 0 },
  };
}

export const FIXTURE_CARD_PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

async function requestJson(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString());
}

export async function startFixtureApi(t: Pick<TestContext, "after">, { apiPath = "", signInEnabled = true, signInProvider, folderPreview = false, readerFixture = false, templateLibrary = false, liveSetup = false, focusSurfaces = false, collectionTags, mixedFeed = false, librarySearch = false, collections = 0, collectionEntries = false, port = 0 }: { /** How many the designer has, where three are not enough. */ collections?: number; /** Whether the server lists collections alone. */ collectionEntries?: boolean; librarySearch?: boolean; /** "named" says so and then answers without entries, like a server that went back to an older version. */ mixedFeed?: boolean | "named"; apiPath?: string; signInEnabled?: boolean; signInProvider?: "google"; folderPreview?: boolean; readerFixture?: boolean; /** "records" is a server whose saved templates have a picture, an author, a date and an address. */ templateLibrary?: boolean | "existing" | "records"; liveSetup?: boolean; focusSurfaces?: boolean; /** Those of the collection. Without them the server is one that has none. */ collectionTags?: string[]; port?: number } = {}) {
  let status = 200;
  let displayName = "Sample Workspace";
  let look = {};
  const requests: RecordedRequest[] = [];
  let instanceWait: Promise<void> | undefined;
  const approvals: any[] = [];
  const unlocks: any[] = [];
  const shareReads: any[] = [];
  const artifactReads: any[] = [];
  const shareOwner = { id: "synthetic-private-user-id", name: "Sam Kim", email: "sam@example.test", avatarUrl: null };
  const sharePeople = [
    { id: "ana", name: "Ana Ruiz", email: "ana@example.test", avatarUrl: null },
    { id: "jae", name: "Jae Lee", email: "jae@example.test", avatarUrl: null },
  ];
  let mainShare: MainShare = { policy: { audience: "tenant", comments: true }, revision: 1, source: "manual",
    sourceId: null, sourceName: null, pending: false, links: 1, canStop: true, follow: null,
    organization: { name: "Sample Workspace", canSelect: true } };
  let bindings: ShareBinding[] = [{ id: "binding-jae", subject: { type: "user", id: "jae" }, subjectName: "Jae Lee",
    roleId: "viewer", revision: 1, person: sharePeople[1] }];
  let rejectShareWrite = false;
  const shareWrites: any[] = [];
  const readerTitle = "Pricing and plans";
  const readerDescription = "Three plans, one usage meter.";
  const readerUser = "synthetic-private-user-id";
  const readerTime = Date.now();
  const readerVersions = ["ver-current", "ver-prior", "ver-first"].map((id, index) => ({
    id, number: 3 - index, current: index === 0, official: index === 0,
    source: "upload", fileCount: 1, createdAt: readerTime - (index + 1) * 3600000,
    entry: "index.html", byteSize: 1460,
  }));
  const readerCommentAt = readerTime - 90 * 60000;
  const readerThread = {
    space: { id: "pricing-discussion", siteId: "fixture-reader", versionId: readerVersions[0].id,
      entry: { kind: "main" }, createdAt: readerCommentAt },
    thread: {
      id: "pricing-example", spaceId: "pricing-discussion", createdBy: "jae", anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" },
      context: { schemaVersion: 1, excerpt: null, originalFilePath: null, rendition: null, assetIds: [] },
      resolution: { status: "open" }, revision: 1, createdAt: readerCommentAt, updatedAt: readerCommentAt,
    },
    messages: { items: [{
      id: "pricing-message", threadId: "pricing-example", authorUserId: "jae", authorDisplayName: "Jae Lee",
      isRoot: true, createdAt: readerCommentAt, editedAt: null, revision: 1,
      content: { state: "visible", body: "Can we show a worked example of usage pricing here?" },
    }], total: 1, nextCursor: null },
    permissions: { canReply: true, canResolve: false, canReopen: false, messages: {} },
  };
  const readerPreview = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      *{box-sizing:border-box}body{margin:0;background:#f8f7f4;color:#24221f;font:16px/1.6 system-ui}
      main{min-height:135vh;padding:clamp(64px,12vw,104px) clamp(24px,10vw,120px)}
      small{color:#67615b}h1{font-size:clamp(32px,7vw,56px);line-height:1.08;margin:12px 0}
      p{max-width:55ch}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:16px;margin-top:32px}
      article{border:1px solid #d8d3cc;border-radius:12px;padding:20px;background:white}h2{font-size:18px;margin:0}
    </style></head><body><main><small>Web page · Product</small><h1>${readerTitle}</h1>
    <p>${readerDescription} This page explains what changes for existing customers and how we migrate them.</p>
    <section><article><h2>Individual</h2>For a single workspace.</article><article><h2>Team</h2>For growing teams.</article><article><h2>Enterprise</h2>For larger organizations.</article></section>
    </main></body></html>`;
  let readerArrival = 0;
  const published: typeof memberSites = [];
  let shareWithdrawn = false, notificationsGone = false;
  let readerChange: Record<string, unknown> = {};
  let launchState: "ready" | "revoked" | "offline" | "disconnected" | "mismatch" = "ready";
  let launchWait: Promise<void> | undefined;
  let previewAnswer: PreviewAnswer | undefined;
  let webOrigin: string | undefined;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://localhost");
    const cookie = request.headers.cookie;
    const protocol = request.headers["x-forwarded-proto"];
    const cookieName = protocol === "https" ? "__Host-reslope_session" : "reslope_session";
    const actor = (cookie ?? "").split(/;\s*/).find(part => part.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
    // Every page asks for it, so it would be in each list of what a page asked.
    if (url.pathname === apiPath + "/api/v1/auth/csrf") {
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token: cookie ? "fixture-csrf" : null }));
    }
    requests.push({
      method: request.method, path: url.pathname, search: url.search, cookie, protocol, authorization: request.headers.authorization,
      realIp: request.headers["x-real-ip"], forwardedFor: request.headers["x-forwarded-for"],
      forwardedHost: request.headers["x-forwarded-host"], origin: request.headers.origin,
    });
    // Fail the worker’s navigation request at the socket. Browser offline emulation may affect only the tab.
    if (launchState === "disconnected" && url.pathname.startsWith(apiPath + "/launch/fixture-reader/")) {
      request.socket.destroy();
      return;
    }
    if (focusSurfaces && url.pathname === apiPath + "/for-agents.md") {
      const guide = await readFile(new URL("../../../src/content/publish-skill.md", import.meta.url), "utf8");
      return response.writeHead(200, { "content-type": "text/markdown" }).end(guide);
    }
    response.setHeader("content-type", "application/json");
    if (url.pathname.endsWith("/s/public-a/og-image.png") || url.pathname.endsWith("/v/public-token/og-image.png")) {
      return response.writeHead(200, {
        "content-type": "image/png", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox", "set-cookie": "fixture=leak", "x-fixture-internal": "1",
      }).end(request.method === "HEAD" ? undefined : FIXTURE_CARD_PNG);
    }
    if (url.pathname.endsWith("/s/moved/og-image.png")) {
      return response.writeHead(302, { location: "http://internal.example/secret" }).end();
    }
    if (/\/(s|v)\/[^/]+\/og-image\.png$/.test(url.pathname)) {
      return response.writeHead(404, { "content-type": "image/png" }).end();
    }
    if (url.pathname === apiPath + "/api/v1/instance") {
      await instanceWait;
      response.writeHead(status);
      return response.end(JSON.stringify(status === 200 ? {
        displayName, ...look, signInEnabled, ...((templateLibrary || mixedFeed || librarySearch || collectionEntries) && { features: [...templateLibrary ? templateLibrary === "existing" ? ["template-library"] : ["template-library", "start-private", ...templateLibrary === "records" ? ["template-records", "template-address"] : []] : [], ...mixedFeed ? ["mixed-feed"] : [], ...librarySearch ? ["library-search"] : [], ...collectionEntries ? ["collection-entries"] : []] }), ...(signInProvider && { signInProvider }), guestSignInEnabled: signInEnabled,
      } : { error: "Synthetic internal details" }));
    }
    if (url.pathname === apiPath + "/api/v1/explore") {
      if (process.env.FIXTURE_EXPLORE === "many") { await feedDelay(); return response.end(JSON.stringify(directory(exploreSites, url))); }
      return response.end(JSON.stringify(directory(publicSites, url)));
    }
    if (url.pathname.startsWith(apiPath + "/api/thumbnails/") && actor === "designer") {
      const slug = decodeURIComponent(url.pathname.slice((apiPath + "/api/thumbnails/").length));
      await new Promise(resolve => setTimeout(resolve, 600 + (hash(slug) % 300)));
      return response.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }).end(await fixtureThumbnail(slug));
    }
    if (url.pathname === apiPath + "/api/v1/oauth/authorize") {
      const callback = url.searchParams.get("callback");
      const mode = url.searchParams.get("fixture");
      if (mode === "invalid") {
        const title = url.searchParams.get("fixture_title") ?? "Invalid authorization request";
        const message = url.searchParams.get("fixture_message") ?? "The request names no client_id.";
        return response.end(JSON.stringify({ kind: "invalid", title, message }));
      }
      if (mode === "redirect") return response.end(JSON.stringify({ kind: "redirect", location: callback }));
      if (!actor) {
        return response.end(JSON.stringify({
          kind: "login", returnTo: "/oauth/authorize" + url.search, guestSignInEnabled: mode !== "team-only",
        }));
      }
      return response.end(JSON.stringify({
        kind: "consent", requestId: "fixture-consent-request", clientName: "Fixture terminal",
        clientHost: "client.example.test", accountLabel: "Sample Member", accountEmail: "member@example.test",
        scopes: ["artifacts:read", "artifacts:write"], returnHost: "127.0.0.1:4123", returnKind: "loopback",
      }));
    }
    if ([`/.well-known/oauth-authorization-server${apiPath}`, `${apiPath}/.well-known/oauth-authorization-server`].includes(url.pathname)) {
      const issuer = `${protocol ?? "http"}://${request.headers.host}${apiPath}`;
      return response.end(JSON.stringify({
        issuer, authorization_endpoint: issuer + "/oauth/authorize", token_endpoint: issuer + "/oauth/token",
      }));
    }
    if (url.pathname === apiPath + "/api/v1/auth/me") {
      const userId = actor === "guest" ? "synthetic-private-guest-id" : actor === "admin" ? "synthetic-private-admin-id" : "synthetic-private-user-id";
      const feedIdentity = url.searchParams.get("controls") === "feed" && actor
        ? { identityDigest: createHash("sha256").update(userId).digest("hex") }
        : {};
      return response.end(JSON.stringify({
        ...feedIdentity, ...(focusSurfaces && { uploadLimits: { archiveChunks: 1, packageUploads: 1 } }), oidcEnabled: signInEnabled, isAdmin: actor === "admin", user: actor ? {
          id: userId, displayName: actor === "admin" ? "Sample Administrator" : "Sample Member",
          email: actor === "admin" ? "sample-admin@example.test" : "sample-member@example.test",
        } : null,
      }));
    }
    if (request.method === "POST" &&
      ["/oauth/decision", "/api/v1/device/approve"].some(path => url.pathname === apiPath + path)) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      if (request.headers.origin !== `http://${request.headers.host}` || !actor) {
        return response.writeHead(403).end("{}");
      }
      if (url.pathname.endsWith("/oauth/decision")) {
        const form = new URLSearchParams(body);
        if (form.get("request") !== "fixture-consent-request") return response.writeHead(400).end("{}");
        approvals.push({ decision: form.get("decision"), origin: request.headers.origin, body });
        return response.writeHead(303, { location: apiPath + "/fixture-callback" }).end();
      }
      const { user_code: code, scopes } = JSON.parse(body);
      if (code === "MORE-1234") {
        const asked = ["sign-ins", "workspaces", "admin"];
        if (String(scopes) !== String(asked)) return response.writeHead(409).end(JSON.stringify({
          code: "confirm_scopes", name: "reslope on sample-mac", scopes: asked, expiresAt: Date.UTC(2027, 0, 24, 12),
        }));
        approvals.push({ code, scopes, origin: request.headers.origin });
        return response.end(JSON.stringify({ ok: true }));
      }
      if (code === "READ-1234" || code === "BOTH-1234") {
        const asked = code === "READ-1234" ? ["read"] : ["read", "admin"];
        if (String(scopes) !== String(asked)) return response.writeHead(409).end(JSON.stringify({ code: "confirm_scopes", name: "reader on sample-mac", scopes: asked, expiresAt: null }));
        approvals.push({ code, scopes, origin: request.headers.origin });
        return response.end(JSON.stringify({ ok: true }));
      }
      if (code !== "ABCD-1234") return response.writeHead(404).end(JSON.stringify({ code: "code_invalid" }));
      approvals.push({ code, origin: request.headers.origin });
      return response.end(JSON.stringify({ ok: true }));
    }
    if (url.pathname === apiPath + "/fixture-callback") {
      response.setHeader("content-type", "text/html");
      return response.end("<h1>Fixture callback</h1>");
    }
    const shareMatch = /^([^/]+)(\/unlock)?$/.exec(url.pathname.slice((apiPath + "/api/v1/shares/").length));
    if (url.pathname.startsWith(apiPath + "/api/v1/shares/") && shareMatch && !(readerFixture && shareMatch[1] === "reader-share")) {
      const [, token, unlock] = shareMatch;
      if (unlock && request.method === "POST") {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const passcode = new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("passcode");
        const origin = request.headers.origin;
        if (origin !== `http://${request.headers.host}`) return response.writeHead(403).end("{}");
        const granted = passcode === "FIXTURE-7";
        unlocks.push({ token, origin, granted });
        const location = apiPath + `/v/${token}` + (granted ? "" : "?e=wrong");
        if (granted) response.setHeader("set-cookie", "fixture_share=admitted; Path=/; HttpOnly; SameSite=Lax");
        return response.writeHead(303, { location }).end();
      }
      shareReads.push({
        token, agent: request.headers["user-agent"], ip: request.headers["x-real-ip"],
        forwardedFor: request.headers["x-forwarded-for"], purpose: request.headers["sec-purpose"],
      });
      if (token === "share-upstream-gone") return response.writeHead(410).end("{}");
      const admitted = cookie?.split(/;\s*/).includes("fixture_share=admitted");
      const publicCard = token === "share-public";
      const title = publicCard ? "Public field guide" : "Private share title";
      const description = publicCard ? "Public link description." : "Confidential share description.";
      const requestedVersion = url.searchParams.get("version");
      let kind = "gone";
      if (token === "share-passcode") kind = admitted ? "read" : "passcode";
      if (token === "app-invite") return response.end(JSON.stringify({ kind: "invitation", title: "Field club", inviter: "Lee",
        accountId: "member", account: "maya@example.test", joined: false }));
      if (token === "share-login") kind = actor ? "read" : "login";
      if (token === "share-forbidden") kind = "forbidden";
      if (publicCard) kind = "read";
      if (requestedVersion === "unknown") kind = "gone";
      return response.end(JSON.stringify(kind === "read" ? {
        kind, slug: "shared-a", title, description, artifactKind: "single", publicCard,
        version: { id: requestedVersion ?? "ver-share" }, source: "raw private fixture source",
      } : { kind }));
    }
    if (url.pathname === apiPath + "/api/v1/artifacts/public-a/official" || url.pathname === apiPath + "/api/v1/artifacts/public-a/versions"
        || (focusSurfaces && url.pathname === apiPath + "/api/v1/artifacts/team-a/versions")) {
      const versions = ["ver-current", "ver-prior"].map((id, index) => ({
        id, number: 2 - index, current: index === 0, official: false,
        source: "upload", fileCount: 1, createdAt: 1_700_000_000_000 - 1000 * index,
      }));
      return response.end(JSON.stringify({ versions, currentVersionId: "ver-current", officialVersionId: null, canManage: false }));
    }
    if (readerFixture) {
      const read = (data: unknown) => response.end(JSON.stringify(data));
      const creator = { name: "Jae Lee", avatar: null, own: false };
      const discussion = { siteId: "fixture-reader", filePath: "index.html", packagePaths: false,
        userId: actor ? readerUser : null, oidcEnabled: false };
      // As `capabilities` in src/lib/access/permissions.ts answers for each role. "member" owns the artifact.
      const owns = actor === "member" || actor === "owner", edits = owns || actor === "editor", comments = edits || actor === "commenter";
      const route = url.pathname.slice(apiPath.length);
      const requested = url.searchParams.get("version");
      const account = "a".repeat(64);
      const shortcut = route.match(/^\/api\/v1\/(?:artifacts\/(team-a|q3)\/launch|launch\/(fixture-reader|fixture-team)\/([a-f0-9]{64}))$/);
      if (shortcut) {
        if (launchWait) await launchWait;
        if (launchState === "offline") return response.writeHead(503).end("{}");
        if (actor !== "member" || launchState === "revoked" || (shortcut[3] && shortcut[3] !== account)) return response.writeHead(404).end("{}");
        const team = shortcut[1] === "team-a" || shortcut[2] === "fixture-team";
        return read({ id: team ? "fixture-team" : "fixture-reader", slug: team ? "team-a" : "q3",
          account: launchState === "mismatch" ? "b".repeat(64) : account, versionId: readerVersions[0].id });
      }
      if (route === "/api/v1/artifacts/team-a" && actor === "member") return read({
        ...memberSites[0], kind: "single", version: readerVersions[0], discussion: { ...discussion, siteId: "fixture-team" },
      });
      if (route === "/api/preview/team-a/" && actor === "member") {
        return response.writeHead(200, { "content-type": "text/html", "content-security-policy": "sandbox" }).end("<h1>Team planning notes</h1>");
      }
      // "reply" is about the version before. "by-link" is for someone who has the discussion through a link, and not the artifact. "shared-reply" is from such a discussion too, for someone who has both.
      const notice = /^\/api\/v1\/notifications\/(reply|by-link|shared-reply)$/.exec(route)?.[1];
      if (notice) {
        const byLink = notice === "by-link";
        if (!actor || notificationsGone) return response.writeHead(404).end('{"error":"Notification not available"}');
        return read({ slug: "q3", title: readerTitle, filePath: "index.html", packagePaths: false, threadId: { reply: "prior-example", "by-link": "linked-example" }[notice] ?? "shared-example", messageId: "pricing-message",
          scope: { siteId: "fixture-reader", versionId: byLink ? "ver-linked" : readerVersions[1].id, entry: notice === "reply" ? { kind: "main" } : { kind: "share", shareId: "share-one" } } });
      }
      if (route === "/api/v1/artifacts/q3" && requested === "ver-linked") return response.writeHead(403).end('{"error":"Access denied","code":"reader_forbidden"}');
      if (route === "/api/v1/notifications" && request.method === "POST") return read({ ok: true });
      const version = readerVersions.find(item => item.id === requested) ?? readerVersions[0];
      if (route === "/api/v1/shares/reader-share") return read(shareWithdrawn ? { kind: "gone" } : { kind: "read", slug: "q3", title: readerTitle,
        description: readerDescription, artifactKind: "single", mode: "view", version, publicCard: false });
      if (route === "/api/v1/artifacts/q3") return read({ slug: "q3", title: readerTitle, description: readerDescription,
        kind: "single", version, discussion,
        ...(owns && liveSetup && { liveSetup: true }),
        ...(edits && { management: { visibility: "private", viewerId: readerUser, emailDomains: [] } }),
        details: { visibility: "private", audience: "private", tags: [], tagGroups: [], pinned: false,
          participants: [{ name: "Jae Lee", role: "author", tone: 2 }, { name: "Ana Ruiz", role: "commenter", tone: 4 }] },
        permissions: { canEditContent: edits, canReadSource: edits, canRename: edits, canRollback: edits, canReadAudit: edits, canManageLifecycle: edits, canDelete: owns, ...(templateLibrary && { canSaveTemplate: owns }) },
        ...readerChange,
      });
      if (route === "/api/preview/q3/") {
        const { status = 200, body = readerPreview, wait = 0 } = previewAnswer?.(request.method === "HEAD") ?? {};
        await (typeof wait === "number" ? delay(wait) : wait);
        return response.writeHead(status, { "content-type": "text/html", "content-security-policy": "sandbox allow-scripts" }).end(body);
      }
      if (actor && route === "/api/v1/artifacts/q3/sharing") {
        return read({ siteId: "fixture-site", visibility: "private", audience: "private", owner: shareOwner, viewerId: shareOwner.id, canManageSharing: false,
          canManageMembers: false, canManageAdmins: false, canReadAudit: false, requiresManagementReason: false, bindings: [], bindingCount: 0, nextCursor: null });
      }
      if (route === "/api/v1/artifacts/q3/official" || route === "/api/v1/artifacts/q3/versions") {
        return read({ versions: readerVersions.map(item => ({ ...item, actor: creator })),
          currentVersionId: readerVersions[0].id, officialVersionId: readerVersions[0].id, canManage: false });
      }
      if (route === "/api/v1/artifacts/q3/comments/permissions") return read({
        canRead: true, canCreate: comments, canReply: comments, canReadVersions: edits,
        userId: discussion.userId, isAuthenticated: !!actor, needsLogin: false,
      });
      if (route === "/api/v1/artifacts/q3/comments/unread") return read({
        initialized: true, since: request.method === "POST" ? Date.now() : readerTime - 1800000,
        snapshotAt: Date.now(), hasMore: false, messages: [],
      });
      if (route === "/api/v1/artifacts/q3/comments/pricing-example") return read(readerThread);
      const noticed = /^\/api\/v1\/artifacts\/q3\/comments\/(prior|linked|shared)-example$/.exec(route)?.[1];
      if (noticed) return read({ ...readerThread, thread: { ...readerThread.thread, id: `${noticed}-example` },
        space: { ...readerThread.space, versionId: noticed === "linked" ? "ver-linked" : readerVersions[1].id, ...(noticed !== "prior" && { entry: { kind: "share", shareId: "share-one" } }) } });
      if (route === "/api/v1/artifacts/q3/comments" || route === "/api/v1/artifacts/q3/comments/aggregate") {
        return read({ items: [readerThread], total: 1, nextCursor: null });
      }
      if (route === "/api/v1/artifacts/q3/likes") return read({ count: 2, liked: false, activity: [
        { ...creator, id: "like-jae", createdAt: readerArrival || readerTime - 3600000 },
        { id: "like-ana", name: "Ana Ruiz", own: false, createdAt: readerTime - 7200000 },
      ] });
    }
    if (focusSurfaces && request.method === "HEAD" && url.pathname === apiPath + "/api/preview/team-a") {
      return response.writeHead(200).end();
    }
    if ((focusSurfaces || readerFixture) && url.pathname === apiPath + "/api/v1/notifications") {
      const items = [
        { id: "mention", createdAt: 1_700_000_000_000, readAt: null, mentioned: true, excerpt: "Could you review the final numbers?" },
        { id: "reply", createdAt: 1_699_999_000_000, readAt: 1_700_000_000_000, mentioned: false, excerpt: "I updated the planning notes." },
      ].map(item => ({ ...item, available: true, author: "Sample Member", agent: false, siteTitle: "Public field guide",
        versionNumber: 2, shared: false, shareLabel: null, threadId: "fixture-thread", messageId: "fixture-message" }));
      return response.end(JSON.stringify(url.searchParams.has("badge") ? { hasUnread: true }
        : { items: url.searchParams.has("unread") ? items.filter(item => !item.readAt) : items, nextCursor: null }));
    }
    if (focusSurfaces && url.pathname === apiPath + "/api/v1/me/sharing/scopes") {
      return response.end(JSON.stringify({ policy: { audience: "tenant", comments: true }, enabled: true }));
    }
    if (focusSurfaces && request.method === "POST" && url.pathname === apiPath + "/api/v1/artifacts") {
      for await (const chunk of request) { void chunk; }
      await delay(1600);
      return response.writeHead(413).end(JSON.stringify({ code: "quota_exceeded",
        details: { kind: "bytes", used: 800_000, limit: 1_000_000, requested: 250_000 } }));
    }
    if (focusSurfaces && url.pathname === apiPath + "/api/v1/uploads/dr7-old") {
      return response.end(JSON.stringify({ versionId: "dr7-old", status: "queued" }));
    }
    const previewSharing = { items: [], unchanged: 1, excluded: 0, snapshot: "fixture-snapshot", confirmation: "fixture-confirmation" };
    if (focusSurfaces && url.pathname === apiPath + "/api/v1/me/sharing/move") {
      return response.end(JSON.stringify(previewSharing));
    }
    if (focusSurfaces && url.pathname.startsWith(apiPath + "/api/v1/authorization/bindings")) {
      response.setHeader("content-type", "application/json");
      if (actor !== "member") return response.writeHead(403).end(JSON.stringify({ error: "Forbidden" }));
      const method = request.method;
      const input = await requestJson(request);
      shareWrites.push({ method, path: url.pathname, input });
      if (rejectShareWrite) {
        rejectShareWrite = false;
        return response.writeHead(403).end(JSON.stringify({ error: "Grant refused" }));
      }
      const id = url.pathname.split("/").at(-1);
      const found = bindings.find(row => row.id === id);
      if (method === "POST") {
        if (bindings.some(row => row.subject.id === input.subject.id)) return response.writeHead(409).end("{}");
        const person = sharePeople.find(person => person.id === input.subject.id);
        if (!person) return response.writeHead(400).end("{}");
        const created = { id: `binding-${person.id}-${shareWrites.length}`, revision: 1, subject: input.subject,
          subjectName: person.name, person, roleId: input.roleId };
        bindings.push(created);
        return response.end(JSON.stringify(created));
      }
      if (!found || found.revision !== input.expectedRevision) return response.writeHead(409).end("{}");
      if (method === "DELETE") {
        bindings = bindings.filter(row => row.id !== id);
        return response.end(JSON.stringify({ ok: true }));
      }
      found.roleId = input.roleId;
      found.revision++;
      return response.end(JSON.stringify(found));
    }
    if (focusSurfaces && url.pathname.startsWith(apiPath + "/api/v1/artifacts/")) {
      const siteRoute = url.pathname.slice((apiPath + "/api/v1/artifacts/").length);
      const readerErrors: Record<string, [number, string]> = {
        "passcode-required": [403, "main_passcode_required"], "access-denied": [403, "reader_forbidden"],
        "missing-version": [404, "reader_version_missing"], "unavailable-artifact": [410, "gone"],
      };
      if (Object.hasOwn(readerErrors, siteRoute)) {
        const [status, code] = readerErrors[siteRoute];
        return response.writeHead(status).end(JSON.stringify({ code }));
      }
      const [, action] = siteRoute.split("/");
      if (actor && action === "main-sharing") {
        if (actor !== "member") return response.writeHead(403).end("{}");
        if (request.method === "PUT") {
          const input = await requestJson(request);
          shareWrites.push({ method: "PUT", path: url.pathname, input });
          if (input.expectedRevision !== mainShare.revision) return response.writeHead(409).end("{}");
          mainShare = { ...mainShare, policy: input.policy, passcode: input.policy.audience === "passcode" ? "code-2468" : null, revision: mainShare.revision + 1 };
        }
        return response.end(JSON.stringify({ ...mainShare, members: bindings.length }));
      }
      if (actor && action === "sharing") {
        if (url.searchParams.get("panel") === "1") {
          const manager = actor === "member";
          const access = (person: SharePerson) => ({ inheritedRole: person.id === "jae" ? "tenant-admin" : null,
            opensMainLink: ["tenant", "login", "anyone", "public"].includes(mainShare.policy.audience) });
          const rosterIdentity = (person: SharePerson) => manager ? person : { ...person, email: null };
          const rows = bindings.map(row => ({ ...row, person: rosterIdentity(row.person), canEdit: manager, access: access(row.person) }));
          if (url.searchParams.has("q")) {
            const term = url.searchParams.get("q")!.toLowerCase();
            const members = manager ? [shareOwner, ...sharePeople].filter(person =>
              [person.name, person.email].some(value => value.toLowerCase().startsWith(term))).map(person => ({
              person, binding: rows.find(row => row.subject.id === person.id) ?? null, access: access(person),
            })) : [];
            return response.end(JSON.stringify({ members }));
          }
          return response.end(JSON.stringify({ siteId: "fixture-site", visibility: "private", audience: mainShare.policy.audience,
            owner: rosterIdentity(shareOwner), viewerId: manager ? shareOwner.id : actor === "signed-out" ? null : "jae", canManageSharing: manager, canManageMembers: manager,
            canManageAdmins: manager, canReadAudit: manager, requiresManagementReason: false, nextCursor: null,
            bindings: rows, bindingCount: rows.length }));
        }
        return response.end(JSON.stringify({ siteId: "fixture-site", visibility: "private", mainAudience: "tenant", canManageMembers: true }));
      }
      if (actor && action === "shares") return response.end(JSON.stringify({ shares: [] }));
      if (actor && action === "views") return response.end(JSON.stringify({ views: [] }));
    }
    const sitePrefix = apiPath + "/api/v1/artifacts/";
    if (url.pathname.startsWith(sitePrefix)) {
      const slug = url.pathname.slice(sitePrefix.length);
      const view = url.searchParams.get("view");
      if (view !== "metadata" && view !== "reader") return response.writeHead(400).end("{}");
      artifactReads.push({
        slug, view, version: url.searchParams.get("version"), agent: request.headers["user-agent"],
        ip: request.headers["x-real-ip"], purpose: request.headers["sec-purpose"],
        dnt: request.headers.dnt, gpc: request.headers["sec-gpc"], authorization: request.headers.authorization,
      });
      const site = publicSites.find(site => site.slug === slug) ??
        (actor ? memberSites.find(site => site.slug === slug) : undefined);
      if (!site) return response.writeHead(404).end("{}");
      const version = url.searchParams.get("version") ?? "ver-current";
      return response.end(JSON.stringify({
        slug, title: site.title, description: site.description, kind: site.kind, version: { id: version },
        ...(focusSurfaces && { permissions: { needsLogin: !actor, canRename: !!actor, canDelete: !!actor, canEditContent: !!actor,
          canRollback: !!actor, canReadSource: !!actor } }),
        ...(focusSurfaces && actor === "member" && { management: { visibility: "private", viewerId: "synthetic-private-user-id", emailDomains: ["example.test"] } }),
        ...(folderPreview && slug === "public-a" && { kind: "folder", discussion: {
          siteId: "folder", userId: actor === "member" ? "synthetic-private-user-id" : null, oidcEnabled: false, shareId: null, filePath: "index.html", packagePaths: true,
        } }),
      }));
    }
    if (url.pathname === apiPath + "/api/preview/shared-a/") {
      const token = url.searchParams.get("__artifact_share");
      const version = url.searchParams.get("__artifact_version");
      if (token !== "share-public" && !(token === "share-passcode" && cookie?.includes("fixture_share=admitted"))) {
        return response.writeHead(404).end("{}");
      }
      if (!version || request.headers.referer) return response.writeHead(400).end("{}");
      response.setHeader("content-type", "text/html");
      response.setHeader("content-security-policy", "sandbox allow-scripts");
      return response.end(`<p id="fixture-preview">Shared preview ${version}</p>`);
    }
    if (url.pathname === apiPath + "/api/preview/public-a" && url.searchParams.get("__artifact_thumb") === "1") {
      response.setHeader("content-type", "text/html");
      response.setHeader("content-security-policy", "sandbox");
      return response.end("<p>Public field guide thumbnail</p>");
    }
    if (folderPreview && url.pathname === apiPath + "/api/preview/public-a/chapters/field%20notes.html") {
      response.setHeader("content-type", "text/html");
      return response.end('<section id="observations">Field observations</section>');
    }
    if (url.pathname === apiPath + "/api/preview/public-a/") {
      response.setHeader("content-type", "text/html");
      response.setHeader("content-security-policy", "sandbox allow-scripts");
      if (folderPreview) {
        const listing = url.searchParams.get("__artifact_listing") === "1";
        return response.end(`<h1>${listing ? "Files" : "Report"}</h1><script>
          const announce = () => parent.postMessage({ type: "artifact:package-location", directory: ${listing} }, "*");
          addEventListener("message", event => {
            if (event.source === parent && event.data?.type === "artifact:package-location-request") announce();
          });
          announce();
        </script>`);
      }
      return response.end(`<p id="fixture-preview">${url.searchParams.get("__artifact_version") === "ver-current" ? "Current preview" : "Earlier preview"}</p>`);
    }
    if (url.pathname === apiPath + "/api/v1/feed") {
      if (actor === "denied") return response.writeHead(403).end(JSON.stringify({ error: "Synthetic grant details" }));
      if (actor === "designer") { await feedDelay(); const feed = designFeed(url, mixedFeed === true, librarySearch);
        return response.end(JSON.stringify(collections ? withCollections(feed, collections, collectionEntries && url.searchParams.get("entries") === "collections", feed.query.pageSize) : feed)); }
      if (actor !== "member" && actor !== "admin" && actor !== "guest") return response.writeHead(401).end("{}");
      const guest = actor === "guest";
      const asked = url.searchParams.get("scope") ?? url.searchParams.get("tab") ?? "feed";
      // Like the server, which has no list for Recent.
      const scope = asked === "recent" ? "owned" : asked;
      const sites = guest ? [] : scope === "public" ? publicSites : [...published, ...memberSites].filter(site => (
        scope === "feed" || (scope === "owned" && site.relationship === "owned") ||
        (scope === "collab" && site.relationship === "shared") || (scope === "pinned" && site.pinned)
      ));
      const listing = directory(sites, url);
      return response.end(JSON.stringify({
        ...listing,
        query: {
          ...listing.query, scope,
          folder: url.searchParams.get("folder") ?? "all",
          sharing: url.searchParams.get("sharing") ?? "all",
        },
        viewer: { userId: guest ? "synthetic-private-guest-id" : actor === "admin" ? "synthetic-private-admin-id" : "synthetic-private-user-id", displayName: guest ? null : "Sample Member", guest },
        folders: { folders: [{ id: "work", name: "Work", createdAt: 1, tags: collectionTags }], assign: {} },
        counts: { all: listing.total, unfiled: listing.total, byId: {} },
        permissions: focusSurfaces ? Object.fromEntries(listing.sites.map(site => [site.slug,
          { canManageSharing: true, canEditContent: true, canReadSource: true, canDelete: true }])) : {},
        tagCounts: fixtureTags.map(tag => ({ tag, count: listing.total })),
      }));
    }
    if (url.pathname === apiPath + "/api/v1/collections/launch") {
      const items = designSites.filter(site => site.folderId === "launch" || site.slug === "tokens" || site.slug === "res");
      if (readerFixture) items.push({ ...items[0], slug: "q3", title: readerTitle });
      return response.end(JSON.stringify({
        state: "ready", name: "Launch", owner: "Sam Kim",
        folders: [{ id: "plan", name: "Plan", count: 2 }, { id: "build", name: "Build", count: items.length - 2 }],
        items: items.map((site, index) => ({ slug: site.slug, folderId: index < 2 ? "plan" : "build", title: site.title, tenantName: "Sample Team", updatedAt: site.updatedAt, comments: index % 2 === 0 })),
      }));
    }
    if (request.method === "GET") {
      const body = settingsBody(url.pathname.slice(apiPath.length), actor);
      if (body !== undefined) return response.end(JSON.stringify(body));
    }
    if (!webOrigin) return response.writeHead(404).end("{}");
    const upstream = forward(new URL(request.url!, webOrigin), { method: request.method, headers: request.headers }, message => {
      response.writeHead(message.statusCode!, message.headers);
      message.pipe(response);
    });
    upstream.on("error", error => response.destroy(error));
    request.pipe(upstream);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return {
    apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}${apiPath}`,
    requests, approvals, unlocks, shareReads, artifactReads, shareWrites,
    refuseNextShareWrite() { rejectShareWrite = true; },
    routeWeb(origin: string) { webOrigin = origin; },
    addReaderActivity() { readerArrival = Date.now(); },
    withdrawShare() { shareWithdrawn = true; },
    /** Gives the artifact of the reader fixture other metadata, such as a status. */
    changeLaunch(state: typeof launchState, wait?: Promise<void>) { launchState = state; launchWait = wait; },
    changeReader(change: Record<string, unknown>) { readerChange = change; },
    advanceReaderVersion() { readerVersions[0].id = "ver-next"; },
    /** Changes what the address of the reader fixture's page answers. */
    changePreview(answer?: PreviewAnswer) { previewAnswer = answer; },
    /** From now on nobody may read what the notifications are about. */
    takeNotifications() { notificationsGone = true; },
    /** An agent has published something for the member. */
    publish(slug: string, title: string) { published.unshift({ ...memberSites[1], slug, title, updatedAt: Date.now() }); },
    fail() { status = 503; },
    recover() { status = 200; },
    /** Holds back what the server says about itself. */
    holdInstance(wait?: Promise<void>) { instanceWait = wait; },
    setLook(value: { color?: string; theme?: string; mark?: string }) { look = value; },
    setDisplayName(value: string) { displayName = value; },
  };
}

export async function launchWebProcess(apiUrl: string, { basePath = "", publicUrl, indexing, hsts, redirectHosts, env }: WebOptions = {}) {
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL("../", import.meta.url),
    env: {
      RESLOPE_API_BASE_URL: apiUrl,
      RESLOPE_BASE_PATH: basePath,
      ...(publicUrl ? { RESLOPE_PUBLIC_URL: publicUrl } : {}),
      ...(indexing === undefined ? {} : { RESLOPE_INDEXING: indexing }),
      ...(hsts === undefined ? {} : { RESLOPE_HSTS: hsts }),
      ...(redirectHosts === undefined ? {} : { RESLOPE_REDIRECT_HOSTS: redirectHosts }),
      ...env,
      HOST: "127.0.0.1",
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
  const exited = once(child, "exit");
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await exited;
  }
  const abort = new AbortController();
  try {
    const ready = async () => {
      for await (const line of createInterface({ input: child.stdout })) {
        if (line.startsWith("Web listening on ")) return new URL(line.slice("Web listening on ".length)).origin;
      }
      throw new Error(`Web exited before listening. ${errors}`);
    };
    const origin = await Promise.race([
      ready(),
      delay(5000, undefined, { signal: abort.signal }).then(() => { throw new Error(`Web startup timed out. ${errors}`); }),
    ]);
    return { origin, stop, exited };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    abort.abort();
  }
}

export async function startWebProcess(t: Pick<TestContext, "after">, apiUrl: string, options?: WebOptions) {
  const web = await launchWebProcess(apiUrl, options);
  t.after(web.stop);
  return web;
}

export async function startWeb(t: Pick<TestContext, "after">, apiUrl: string, options?: WebOptions) {
  return (await startWebProcess(t, apiUrl, options)).origin;
}
