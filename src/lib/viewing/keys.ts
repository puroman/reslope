import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Site } from "@/lib/types";

// A sandboxed page has no origin, so the browser sends no cookies with its images, styles and
// scripts. The key stands in for them. It sits in the path because relative addresses keep the
// path and drop the query.

export const PREVIEW_KEY_TTL_MS = 30 * 60 * 1000;
const RENDERER_TTL_MS = 2 * 60 * 1000;
export const PREVIEW_KEY_SEP = "~"; // never part of a slug

/** Who a key was issued to and why. The field names are inside keys already in use. */
export interface PreviewGrant {
  versionId: string;
  readerBinding?: string;
  publicReader?: true;
  /** Asked for by an app, which has its own controls and may put a page of its own around this one. */
  forApp?: true;
  shareId: string | null;
  userId: string | null;
  anonOwnerHash: string | null;
  fingerprint: string;
  management?: "platform-admin" | "tenant-admin";
  sessionId?: string;
  editTokenHash?: string;
  operator?: string;
  receiptShareId?: string;
  mainPasscodeId?: string;
  renderer?: "thumbnail";
  thumbnailSnapshot?: string;
}

/** A grant as its key holds it, with the moment that key ends. */
export type OpenedGrant = PreviewGrant & { expiresAt: number };

type Owner = Pick<Site, "id" | "tenantId">;
const cipherKey = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "reslope", "preview-v3", 32));
const scope = (site: Owner) => Buffer.from(`preview-v3|${site.id}|${site.tenantId}`);

export function splitSlugKey(segment: string): { slug: string; key: string | null } {
  const [slug] = segment.split(PREVIEW_KEY_SEP, 1);
  return { slug, key: segment.slice(slug.length + 1) || null };
}

/** `v3.` and then, in base64url: a 12-byte nonce, a 16-byte tag and the sealed grant. */
export function sealGrant(secret: string, site: Owner, grant: PreviewGrant, now: number): string {
  const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", cipherKey(secret), nonce).setAAD(scope(site));
  const expiresAt = now + (grant.renderer ? RENDERER_TTL_MS : PREVIEW_KEY_TTL_MS);
  const sealed = Buffer.concat([cipher.update(JSON.stringify({ ...grant, expiresAt })), cipher.final()]);
  return `v3.${Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString("base64url")}`;
}

/** The grant inside a key, or null when the key is damaged, expired or belongs to another artifact. */
export function openGrant(secret: string, site: Owner, key: string, now: number): OpenedGrant | null {
  const sealed = /^v3\.([^.]+)$/.exec(key);
  if (!sealed) return null;
  try {
    const bytes = Buffer.from(sealed[1], "base64url");
    const cipher = createDecipheriv("aes-256-gcm", cipherKey(secret), bytes.subarray(0, 12), { authTagLength: 16 });
    cipher.setAAD(scope(site)).setAuthTag(bytes.subarray(12, 28));
    const grant = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    return grant.expiresAt > now && typeof grant.versionId === "string" && typeof grant.fingerprint === "string" ? grant : null;
  } catch {
    return null;
  }
}
