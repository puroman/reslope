import { localPath } from "@/lib/app-path";
import { isSecureRequest, readCookie } from "@/lib/http";

type Receipt = [slug: string, token: string];
const capacity = 8;
const byteLimit = 3000;
const key = (secure: boolean) => secure ? "__Host-ah_edit" : "ah_edit";

function valid(value: unknown): value is Receipt {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [slug, token] = value;
  return typeof slug === "string" && /^[A-Za-z0-9_-]+$/.test(slug) && typeof token === "string";
}

function saved(request: Request, name: string): Receipt[] {
  const text = readCookie(request, name);
  if (!text) return [];
  try {
    if (encodeURIComponent(text).length > byteLimit) return [];
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter(valid).slice(-capacity) : [];
  } catch {
    return [];
  }
}

export function anonymousEditToken(request: Request) {
  const path = localPath(new URL(request.url).pathname);
  const slug = /^\/(?:s|api\/(?:preview|sites))\/([\w-]+)(?=[~/]|$)/.exec(path)?.[1];
  if (!slug) return "";
  for (const [site, token] of saved(request, key(isSecureRequest(request)))) {
    if (site === slug) return token;
  }
  return "";
}

export function anonymousEditCookie(request: Request, slug: string, token: string) {
  const secure = isSecureRequest(request), name = key(secure);
  const entries = saved(request, name).filter(([site]) => site !== slug);
  entries.push([slug, token]);
  let start = Math.max(0, entries.length - capacity);
  let value: string;
  do {
    value = encodeURIComponent(JSON.stringify(entries.slice(start++)));
  } while (value.length > byteLimit);
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600${secure ? "; Secure" : ""}`;
}
