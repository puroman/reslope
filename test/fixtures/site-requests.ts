import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { beforeEach, vi } from "vitest";
import { POST as save } from "@/lib/application/edit";
import { POST as copy } from "@/lib/application/fork";
import { POST as restore } from "@/lib/application/rollback";
import { DELETE as remove, PATCH as rename } from "@/lib/application/site";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { createSite } from "@/lib/sites";
import { browserAccounts, origin } from "./browser-account";

export const refusedOrigins = [
  { source: "a sandbox", value: "null" },
  { source: "an omitted header", value: undefined },
  { source: "another site", value: "https://unrelated.example" },
];
export const changes = ["rename", "remove", "restore", "copy"] as const;
export type HeadersForWrite = Record<string, string>;

export function siteRequests() {
  browserAccounts({ oidc: true });
  beforeEach(() => {
    __resetRateLimitForTests();
    vi.stubEnv("RESLOPE_DATA_DIR", resolve(process.env.RESLOPE_DATA_DIR!));
  });
}

export function withOrigin(headers: HeadersForWrite, value?: string) {
  return value === undefined ? headers : { ...headers, origin: value };
}

export function send(path: string, headers: HeadersForWrite, data?: unknown, method = "POST") {
  const request = new Request(origin + "/api/" + path, { method, headers, body: JSON.stringify(data) });
  if (data !== undefined) request.headers.set("content-type", "application/json");
  return request;
}

export async function publication(anonymous = true) {
  const anonOwnerId = "anon_" + randomUUID();
  const { site } = await createSite(
    { mode: "paste", html: "<title>Field notes</title><body>Draft</body>" },
    anonymous ? { anonOwnerId } : {},
  );
  const { slug, editToken, currentVersionId } = site;
  const path = "sites/" + slug;
  const context = { params: Promise.resolve({ slug }) };
  function change(action: typeof changes[number] | "save", headers: HeadersForWrite) {
    switch (action) {
      case "save": return save(send(path + "/edit", headers, { content: "<body>Final</body>" }), context);
      case "rename": return rename(send(path, headers, { title: "Trip log" }, "PATCH"), context);
      case "remove": return remove(send(path, headers, undefined, "DELETE"), context);
      case "restore": return restore(send(path + "/rollback", headers, { versionId: currentVersionId }), context);
      case "copy": return copy(send(path + "/fork", headers), context);
    }
  }
  return {
    site, change, token: { "x-edit-token": editToken },
    owner: { cookie: "__Host-reslope_anon=" + anonOwnerId, "x-forwarded-proto": "https" },
  };
}
