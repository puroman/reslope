import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, vi } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { __resetStorageForTests } from "@/lib/storage";
import { isolatePostgres } from "./isolated-postgres";

export const home = "http://studio.example.org";
export const bearer = (secret: string) => ({ authorization: "Bearer " + secret });
export const draft = { mode: "paste", title: "March survey", html: "<h1>Field <em>observations</em></h1>" };

export function post(url: string, data: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data),
  });
}

export function signInEnabled(enabled = true) {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", enabled ? "https://login.example.org" : undefined);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", enabled ? "studio" : undefined);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", enabled ? "fixture" : undefined);
}

export function separateAccounts() {
  isolatePostgres();
  beforeEach(() => {
    const storage = mkdtempSync(join(tmpdir(), "agent-account-"));
    vi.stubEnv("RESLOPE_DATA_DIR", storage);
    vi.stubEnv("RESLOPE_STORAGE_DRIVER", "local");
    vi.stubEnv("RESLOPE_PUBLIC_URL", undefined);
    vi.stubEnv("RESLOPE_BASE_PATH", "");
    vi.stubEnv("RESLOPE_CREATE_POLICY", undefined);
    signInEnabled(false);
    return async () => {
      vi.useRealTimers();
      await closeDbForTests();
      __resetStorageForTests();
      __resetRateLimitForTests();
      vi.unstubAllEnvs();
      rmSync(storage, { force: true, recursive: true });
    };
  });
}

export async function member(address = home, emailVerified = true) {
  const subject = randomUUID();
  const email = subject + "@example.org";
  const { id } = await upsertUser({ providerSubject: subject, authProvider: "test", email, emailVerified });
  const { session, cookie } = await mintSession(new Request(address), id);
  return { id, email, session, headers: { origin: new URL(address).origin, cookie: cookie.split(";")[0] } };
}

export type Member = Awaited<ReturnType<typeof member>>;
