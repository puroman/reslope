// Binds the access keys in lib/viewing to the stored secret and the mount path.
import { appPath } from "@/lib/app-path";
import { previewSecret } from "@/lib/preview-secret";
import type { Site } from "@/lib/types";
import { openGrant, PREVIEW_KEY_SEP, sealGrant, type OpenedGrant, type PreviewGrant } from "@/lib/viewing/keys";

export { PREVIEW_KEY_SEP, PREVIEW_KEY_TTL_MS, splitSlugKey, type PreviewGrant } from "@/lib/viewing/keys";

export function previewBaseHref(slug: string, key: string | null): string {
  return appPath(`/api/preview/${encodeURIComponent(slug)}${key ? PREVIEW_KEY_SEP + key : ""}/`);
}

export async function mintScopedPreviewKey(site: Site, grant: PreviewGrant, now = Date.now()): Promise<string> {
  return sealGrant((await previewSecret()).secret, site, grant, now);
}

export async function readScopedPreviewKey(key: string | null, site: Site, now = Date.now()): Promise<OpenedGrant | null> {
  return key ? openGrant((await previewSecret()).secret, site, key, now) : null;
}
