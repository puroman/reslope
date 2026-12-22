import { createHash } from "node:crypto";
import { afterEach, beforeEach, vi } from "vitest";
import { GET } from "@/lib/application/preview-file";
import { closeDbForTests } from "@/lib/db";
import { mintScopedPreviewKey } from "@/lib/preview-key";
import type { Site } from "@/lib/types";

export const origin = "https://exhibit.example.test";
export const hash = (text: string) => createHash("sha256").update(text).digest("hex");

beforeEach(() => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
});
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

export function preview(segment: string, file: string | string[] = "", search = "", headers: HeadersInit = {}) {
  const path = Array.isArray(file) ? file : file ? file.split("/") : undefined;
  const url = new URL(`/api/preview/${segment}/${path?.join("/") ?? ""}`, origin);
  url.search = search;
  const params = { slug: segment, path };
  return GET(new Request(url, { headers }), { params: Promise.resolve(params) });
}

export function issue(site: Site, issuedAt?: number) {
  return mintScopedPreviewKey(site, {
    versionId: site.currentVersionId, editTokenHash: hash(site.editToken),
    userId: null, shareId: null, anonOwnerHash: null, fingerprint: "",
  }, issuedAt);
}

export async function keyed(site: Site) {
  return site.slug + "~" + await issue(site);
}
