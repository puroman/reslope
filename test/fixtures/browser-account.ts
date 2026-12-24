import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, vi } from "vitest";
import { upsertUser } from "@/lib/db-accounts";
import { mintSession, resolveSession } from "@/lib/session";
import { names, previousNames } from "@/lib/sign-in/cookies";
import { closeDbForTests } from "@/lib/db";
import { isolatePostgres } from "./isolated-postgres";

export const origin = "https://desk.example";
export const issuer = "https://identity.example/team";
export const client = "desk-browser";
export const current = names(true);
export const previous = previousNames(true);

export function mountAt(path: string) {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin + path);
  vi.stubEnv("RESLOPE_BASE_PATH", path);
}

export function configureProvider(enabled: boolean) {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", enabled ? issuer : undefined);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", enabled ? client : undefined);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", enabled ? "local-fixture" : undefined);
}

export function browserAccounts({ oidc = false } = {}) {
  isolatePostgres();
  beforeEach(() => {
    vi.stubEnv("RESLOPE_BASE_PATH", "");
    vi.stubEnv("RESLOPE_PUBLIC_URL", undefined);
    vi.stubEnv("RESLOPE_OIDC_REDIRECT_PATH", undefined);
    configureProvider(oidc);
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await closeDbForTests();
  });
}

export const member = () => upsertUser({ authProvider: "oidc", providerSubject: randomUUID() });
export const pair = (line: string) => line.split(";")[0];
export const visit = (cookie?: string) => new Request(origin + "/api/v1/auth/me", {
  headers: cookie === undefined ? {} : { cookie },
});
export const identify = (...cookies: string[]) => resolveSession(visit(cookies.join("; ")));

export async function signIn(userId: string, kind: "session" | "automatic" = "session", request = visit()) {
  const { session, cookie } = await mintSession(request, userId, { automatic: kind === "automatic" });
  return { ...session, credential: pair(cookie), legacy: pair(cookie).replace(current[kind], previous[kind]) };
}
