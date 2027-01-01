// Answers one request for a site. Everything it needs comes from the caller, so a live page and a preview are made in the same way.
import { requestPath, typeOf } from "./files";
import { read, styleHashes } from "./html";
import { hashedName, policyOf, SVG_POLICY } from "./policy";
import { indexed, resolve } from "./resolve";
import type { SiteRules } from "./rules";

/** What a page may read: files of the one version that was approved, and nothing else. */
export interface Source { file(path: string): Promise<Uint8Array | null> }
export interface Visit {
  /** The address as the browser sent it, with its query. */
  target: string;
  /** The host name of the app, which no page of a site may reach. */
  app: string;
  /** A staging address, or a page that must not be found. */
  noindex: boolean;
  /** A preview. Nothing of it may stay in a browser or anywhere else. */
  preview?: boolean;
}
export interface Page {
  status: number;
  headers: Record<string, string>;
  /** The page itself, or the file that the caller sends. */
  body: Uint8Array | null;
  file: string | null;
  /** The address below /_media/ of an object that the caller sends. */
  media?: string;
}

const age = (seconds: number) => seconds ? `public, max-age=${seconds}` : "public, max-age=0, no-cache";
const isPage = (type: string) => type.startsWith("text/html");

export async function serve(rules: SiteRules, source: Source, visit: Visit): Promise<Page> {
  const path = requestPath(visit.target), answer = path === null ? { kind: "missing" as const } : resolve(rules, path);
  const found = visit.noindex || visit.preview ? "noindex, nofollow" : path !== null && !indexed(rules, path) ? "noindex" : null;
  const headers = (type: string, cache: string): Record<string, string> => ({
    "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": visit.preview ? "no-store" : cache,
    "Referrer-Policy": rules.headers["Referrer-Policy"] ?? "strict-origin-when-cross-origin",
    "Content-Security-Policy": type === "image/svg+xml" ? SVG_POLICY : policy(rules, visit.app),
    ...(rules.headers["X-Frame-Options"] && { "X-Frame-Options": rules.headers["X-Frame-Options"] }),
    ...(rules.headers["Permissions-Policy"] && { "Permissions-Policy": rules.headers["Permissions-Policy"] }),
    ...(found && { "X-Robots-Tag": found }),
  });
  const html = async (body: Uint8Array, cache: string, status = 200): Promise<Page> => {
    const result = { status, headers: headers("text/html; charset=utf-8", cache), body, file: null };
    if (rules.inlineStyles === "hashes") result.headers["Content-Security-Policy"] = policy(rules, visit.app, await styleHashes(read(new TextDecoder().decode(body))));
    return result;
  };
  const absent = async (status: 404 | 410): Promise<Page> => {
    const file = rules.notFound?.file, body = file ? await source.file(file) : null;
    const page = body ? await html(body, "no-store", status) : { status, headers: headers("text/html; charset=utf-8", "no-store"), body: null, file: null };
    page.headers["X-Robots-Tag"] = "noindex";
    return page;
  };

  if (answer.kind === "redirect") {
    const query = visit.target.indexOf("?"), to = answer.to + (query < 0 || answer.to.includes("?") ? "" : visit.target.slice(query).split("#")[0]);
    return { status: answer.status, headers: { Location: to, "Cache-Control": visit.preview ? "no-store" : "public, max-age=0, no-cache" }, body: null, file: null };
  }
  if (answer.kind === "gone") return absent(410);
  if (answer.kind === "media") {
    // It stops with the last publication that shows it, so a browser always asks again.
    const type = typeOf(answer.path), result: Page = { status: 200, headers: headers(type, "public, max-age=0, no-cache"), body: null, file: null, media: answer.path };
    if (!/^image\/|\/pdf$/.test(type)) result.headers["Content-Disposition"] = "attachment";
    return result;
  }
  if (answer.kind !== "file") return absent(404);
  const type = typeOf(answer.file);
  if (isPage(type)) {
    const body = await source.file(answer.file);
    return body ? html(body, age(rules.cache.html)) : absent(404);
  }
  const lasting = answer.immutable || hashedName(answer.file);
  const result = { status: 200, headers: headers(type, lasting ? "public, max-age=31536000, immutable" : age(rules.cache.assets)), body: null, file: answer.file };
  if (type === "application/octet-stream") result.headers["Content-Disposition"] = "attachment";
  return result;
}
const policy = (rules: SiteRules, app: string, styles?: string[]) => policyOf(rules.csp, { app, styles, framed: rules.headers["X-Frame-Options"] === "DENY" ? "'none'" : "'self'" });
