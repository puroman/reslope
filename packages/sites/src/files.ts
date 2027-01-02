// Which file of a version an address means, and what type it is sent with.
const types: Record<string, string> = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", xml: "application/xml; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", webmanifest: "application/manifest+json",
  woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", avif: "image/avif",
  gif: "image/gif", ico: "image/x-icon", svg: "image/svg+xml", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", pdf: "application/pdf", wasm: "application/wasm",
  zip: "application/zip", epub: "application/epub+zip", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const typeOf = (path: string) => types[/\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? ""] ?? "application/octet-stream";

/** The first words of addresses that belong to the app on its own host. Here they open nothing, whatever a version contains. */
const RESERVED = /^(?:api|mcp|oauth|sign-in|s|v|internal|\.well-known)(?:\/|$)/i;
/** A rules file cannot give these away either. /_media/ holds the pictures of the media store. */
export const reservedPath = (path: string) => RESERVED.test(path.slice(1)) || /^\/_media(?:\/|$)/i.test(path);
/** The path of a request, decoded once. Null for one that could leave the site or name something hidden. */
export function requestPath(target: string): string | null {
  const raw = target.split("?", 1)[0];
  // Longer than any address of a page, and each part of it would be looked up.
  if (raw.length > 4000 || !raw.startsWith("/") || /%2f|%5c|\\/i.test(raw)) return null;
  let path: string;
  try { path = decodeURIComponent(raw); } catch { return null; }
  if (/[\0-\x1f\x7f]/.test(path) || path.includes("//") || RESERVED.test(path.slice(1))) return null;
  return path.split("/").some(part => part.startsWith(".") || part.toLowerCase() === "cname") ? null : path;
}
export function publicPath(target: string): string | null {
  const path = requestPath(target);
  return path === null ? null : path.slice(1) + (path.endsWith("/") ? "index.html" : "");
}
