import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertOauthTokens, insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { createId, type InsertSiteInput } from "@/lib/metadata-model";
import { insertSiteWithVersion } from "@/lib/publication-service";
import { hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { __resetStorageForTests } from "@/lib/storage";
import { isolatePostgres } from "./isolated-postgres";

export const origin = "https://workspace.example";
const credential = "console-fixture";
export const operator = { authorization: "Bearer " + credential };
export type Credentials = Record<string, string>;

export function workspace(mode: "console" | "directory" | "personal" = "personal") {
  isolatePostgres();
  let directory: string;
  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "workspace-"));
    vi.stubEnv("RESLOPE_DATA_DIR", mode === "console" ? directory : relative(process.cwd(), directory));
    if (mode === "console") vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", credential);
    // Both the console totals and the signed-in feed include other accounts' publications.
    if (mode === "personal" || process.env.RESLOPE_DB_DRIVER !== "postgres") return;
    const [{ name }] = await rbacQuery("SELECT current_schema() AS name");
    if (!/^test_[0-9a-f]{32}$/.test(String(name))) throw new Error("Expected an isolated test schema");
    if (mode === "directory") await rbacQuery("DELETE FROM sites");
    else await rbacQuery("TRUNCATE users, sites, admin_log, publish_tokens, sessions, settings, audit_log, rbac_audit CASCADE");
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeDbForTests();
    __resetStorageForTests();
    __resetRateLimitForTests();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });
}

export function configureLogin() {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "workspace");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "fixture");
}

export function request(path: string, headers: Credentials = {}, method = "GET", data?: unknown) {
  const req = new Request(origin + path, {
    method, headers: { "x-forwarded-proto": "https", ...headers }, body: JSON.stringify(data),
  });
  if (data !== undefined) req.headers.set("content-type", "application/json");
  return req;
}

export function route<T extends object>(params: T) {
  return { params: Promise.resolve(params) };
}

export function account(displayName?: string) {
  return upsertUser({ authProvider: "fixture", providerSubject: createId("subject"), displayName });
}

export async function signIn(name = createId("reader"), verified = true) {
  const email = name + "@example.org";
  const { id } = await upsertUser({
    authProvider: "fixture", providerSubject: createId("subject"), email, emailVerified: verified, displayName: name,
  });
  const { session, cookie } = await mintSession(request("/"), id);
  return { id, email, session, headers: { cookie: cookie.split(";")[0], origin } };
}

export async function personalToken(userId: string, scopes: string | null = null) {
  const value = "ahp_" + createId("publisher");
  await insertPublishToken({ userId, id: hashTokenSecret(value), name: "Publisher", createdAt: Date.now(), scopes, expiresAt: scopes ? Date.now() + 60_000 : null });
  return { authorization: "Bearer " + value };
}

/** An app the person let in, with the scopes it was given. */
export async function connectApp(userId: string, clientId: string, scope: string) {
  const now = Date.now(), grantId = createId("grant"), secret = OAUTH_ACCESS_TOKEN_PREFIX + createId("access");
  const grant = { userId, grantId, clientId, clientName: "Maps", scope, resource: origin + "/api", grantCreatedAt: now,
    createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000, lastUsedAt: null, revokedAt: null };
  await insertOauthTokens([
    { ...grant, id: createId("refresh"), kind: "refresh" },
    { ...grant, id: hashTokenSecret(secret), kind: "access" },
  ]);
  return { grantId, headers: { authorization: "Bearer " + secret } };
}

type Publication = Partial<Pick<InsertSiteInput, "ownerId" | "anonOwnerId" | "tenantId" | "title" | "visibility">>;

export async function publication(fields: Publication = {}) {
  const id = createId("site");
  const version = createId("version");
  const site = {
    id, slug: id, title: "Field guide", kind: "single" as const, editToken: "fixture-edit",
    visibility: "private" as const, ...fields,
  };
  await insertSiteWithVersion(site, {
    id: version, siteId: id, source: "upload", entry: "index.html", fileCount: 1, byteSize: 1,
  });
  return { ...site, version };
}
