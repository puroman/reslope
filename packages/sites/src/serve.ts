// Answers one request for a site. Everything it needs comes from the caller, so a live page and a preview are made in the same way.
import { requestPath, typeOf } from "./files";
import { read, relocate, styleHashes } from "./html";
import { generate, headOfFile, numberOf, renderTemplate, type Place, type Source } from "./pages";
import { hashedName, policyOf, SVG_POLICY } from "./policy";
import type { RunningPlugin } from "./plugins";
import { indexed, resolve } from "./resolve";
import type { SiteRules } from "./rules";
import { readPage, withHead } from "./seo";
import { barHash, shareBar } from "./shares";

export interface Visit {
  /** The address as the browser sent it, with its query. */
  target: string;
  /** The host name of the app, which no page of a site may reach. */
  app: string;
  /** The main host name of the site, which every page names as its address. */
  host: string;
  /** A staging address, or a page that must not be found. */
  noindex: boolean;
  /** The main host name is another one, so lists of addresses are right here too. */
  mirror?: boolean;
  /** A preview. Nothing of it may stay in a browser or anywhere else. */
  preview?: boolean;
  /** Where the site stands when it is not at the top of its address, such as /previews/abc. Addresses in pages and styles get it in front. */
  base?: string;
  /** A shared link on the share domain. It tells other sites nothing about the address of its visitors. */
  share?: boolean;
  /** Where the comments of a shared link are. Every page then gets a small bar that leads there. */
  bar?: string;
  /** Names the icon that somebody set for the site. It takes the place of the one that a page links. */
  icon?: string;
}
export interface Page {
  status: number;
  headers: Record<string, string>;
  /** The page itself, or the file that the caller sends. */
  body: Uint8Array | null;
  file: string | null;
  /** The address below /_media/ of an object that the caller sends. */
  media?: string;
  /** The parameters of the query that change this page. Any other one leads to the same page. */
  reads?: string[];
  /** A plugin answered a question of this visitor, or it failed. The next visitor gets a fresh answer. */
  once?: boolean;
}
/** A hook of a plugin. Sites makes its own feeds, lists and heads behind the same one, before any plugin is asked. */
export type SiteHooks = Pick<RunningPlugin, "name" | "routes" | "renders" | "route" | "render">;

const REVALIDATE = "public, max-age=0, no-cache", HTML = "text/html; charset=utf-8", MOST_HTML = 5 * 1024 * 1024;
const age = (seconds: number) => seconds ? `public, max-age=${seconds}` : REVALIDATE;
const encode = (text: string) => new TextEncoder().encode(text);

/** Names an answer in a cache by what it reads of the query. Anything else in an address must not fill the cache. */
export function questionOf(target: string, reads: string[]): string {
  if (!reads.length) return "";
  const query = new URLSearchParams(target.split("#", 1)[0].split("?", 2)[1] ?? "");
  return reads.map(name => name === "page" ? numberOf(query) ?? "none" : encodeURIComponent(query.get(name)?.slice(0, 20) ?? "")).join(" ");
}

export async function serve(rules: SiteRules, source: Source, visit: Visit, plugins: SiteHooks[] = []): Promise<Page> {
  const path = requestPath(visit.target), answer = path === null ? { kind: "missing" as const } : resolve(rules, path), query = new URLSearchParams(visit.target.split("#", 1)[0].split("?", 2)[1] ?? "");
  const closed = visit.noindex || !!visit.preview, place: Place = { rules, source, origin: `https://${visit.host}`, noindex: closed };
  const headers = (type: string, cache: string, noindex = false): Record<string, string> => ({
    "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": visit.preview ? "private, no-store" : cache,
    "Referrer-Policy": visit.preview || visit.share ? "no-referrer" : rules.headers["Referrer-Policy"] ?? "strict-origin-when-cross-origin",
    "Content-Security-Policy": type === "image/svg+xml" ? SVG_POLICY : policy(rules, visit.app),
    ...(rules.headers["X-Frame-Options"] && { "X-Frame-Options": rules.headers["X-Frame-Options"] }),
    ...(rules.headers["Permissions-Policy"] && { "Permissions-Policy": rules.headers["Permissions-Policy"] }),
    ...(closed ? { "X-Robots-Tag": "noindex, nofollow" } : noindex || (path !== null && !indexed(rules, path)) ? { "X-Robots-Tag": "noindex" } : {}),
  });
  const about = { name: rules.site.name ?? null, host: visit.host, language: rules.site.locales?.default ?? rules.site.language ?? null, preview: !!visit.preview };
  // Plugins change the text of a page and nothing else. The headers, with the hashes of its styles, are made from what they return.
  const html = async (text: string, cache: string, status = 200, noindex = false): Promise<Page> => {
    let once = false;
    for (const plugin of plugins) {
      if (!plugin.renders || text.length > MOST_HTML) continue;
      try { text = await plugin.render({ path: path ?? "/", html: text, site: about }); } catch (error) { once = true; console.error("[sites] plugin", plugin.name, (error as Error).message); }
    }
    const placed = (visit.base ? relocate(text, visit.base) : text) + (visit.bar ? shareBar(visit.bar) : ""), result: Page = { status, headers: headers(HTML, once ? REVALIDATE : cache, noindex), body: encode(placed), file: null, ...(once && { once }) };
    if (rules.inlineStyles === "hashes") result.headers["Content-Security-Policy"] = policy(rules, visit.app, await styleHashes(read(placed)));
    // Next to a hash, 'unsafe-inline' would stop working for the other styles of the page.
    else if (visit.bar && !(rules.csp["style-src"] ?? rules.csp["default-src"])?.includes("'unsafe-inline'")) result.headers["Content-Security-Policy"] = policy(rules, visit.app, [await barHash()]);
    return result;
  };
  const absent = async (status: 404 | 410): Promise<Page> => {
    const { file, template } = rules.notFound ?? {};
    const made = template ? await renderTemplate(place, template, null, path ?? "/", {}, query, status) : null, body = file ? await source.file(file) : null, written = body && new TextDecoder().decode(body);
    const text = made?.kind === "page" ? withHead(readPage(made.html), made.head && made.head.html, made.lang, visit.icon) : written && visit.icon ? withHead(readPage(written), null, "", visit.icon) : written;
    const page = text ? await html(text, "no-store", status) : { status, headers: headers(HTML, "no-store"), body: null, file: null };
    page.headers["X-Robots-Tag"] = closed ? "noindex, nofollow" : "noindex";
    if (visit.preview) page.headers["Cache-Control"] = "private, no-store";
    return page;
  };
  // A header takes ASCII only, and rules can name an address as people read it.
  const redirect = (to: string, status: number): Page => ({ status, headers: { Location: (visit.base && to.startsWith("/") ? visit.base + to : to).replace(/[^\x21-\x7e]+/g, text => encodeURIComponent(text.toWellFormed())), "Cache-Control": visit.preview ? "private, no-store" : REVALIDATE, ...(visit.preview && { "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" }) }, body: null, file: null });

  switch (answer.kind) {
    case "redirect": {
      const query = visit.target.indexOf("?");
      return redirect(answer.to + (query < 0 || answer.to.includes("?") ? "" : visit.target.slice(query).split("#")[0]), answer.status);
    }
    case "gone": return absent(410);
    case "missing": {
      // Only an address that the site leaves empty goes to a plugin.
      const plugin = path === null ? undefined : plugins.find(({ routes }) => routes.includes(path)), made = await plugin?.route({ path: path!, query: Object.fromEntries([...query].slice(0, 50)), site: about });
      if (!made) return absent(404);
      const page = made.type === "text/html" ? await html(made.body, REVALIDATE) : { status: 200, headers: headers(`${made.type}; charset=utf-8`, REVALIDATE), body: encode(made.body), file: null } as Page;
      return query.size ? { ...page, once: true } : page;
    }
    case "media": {
      // It stops with the last publication that shows it, so a browser always asks again.
      const type = typeOf(answer.path), result: Page = { status: 200, headers: headers(type, REVALIDATE), body: null, file: null, media: answer.path };
      if (!/^image\/|\/pdf$/.test(type)) result.headers["Content-Disposition"] = "attachment";
      return result;
    }
    case "template": {
      const made = await renderTemplate(place, answer.template, answer.route, path!, answer.params, query);
      if (made.kind === "missing") return absent(404);
      if (made.kind === "moved") return redirect(made.to, 301);
      // Only a whole page is completed. Nothing is added to one that wrote {{ seo }} itself.
      return { ...await html(withHead(readPage(made.html), made.head && made.head.html, made.lang, visit.icon), age(rules.cache.html), 200, made.noindex), ...(answer.route.pagination && { reads: ["page"] }) };
    }
    case "file": break;
    default: {
      // The address of a test site belongs into no list. One that stands for another host name shows the list of that one.
      const made = answer.kind === "sitemap" && closed && !visit.mirror ? null : await generate(place, answer, path!, query);
      if (!made) return absent(404);
      const result: Page = { status: 200, headers: headers(made.type, age(answer.kind === "feed" ? rules.cache.feeds : 0), answer.kind === "json"), body: encode(made.body), file: null, ...(answer.kind === "json" && { reads: ["page", "pageSize", "locale"] }) };
      if (answer.kind === "json" && !visit.preview) result.headers["Access-Control-Allow-Origin"] = "*";
      return result;
    }
  }
  const type = typeOf(answer.file);
  if (type === HTML) {
    const body = await source.file(answer.file);
    if (!body) return absent(404);
    const text = new TextDecoder().decode(body);
    if (answer.route?.preserveHead || body.length > MOST_HTML) return html(text, age(rules.cache.html));
    const page = readPage(text), noindex = closed || !indexed(rules, path!), head = headOfFile(place, path!, answer.route, page.about, noindex);
    return html(withHead(page, head.html, answer.route?.locale ?? rules.site.language ?? rules.site.locales?.default ?? "", visit.icon), age(rules.cache.html), 200, noindex);
  }
  const lasting = answer.immutable || hashedName(answer.file);
  const result = { status: 200, headers: headers(type, lasting ? "public, max-age=31536000, immutable" : age(rules.cache.assets)), body: null, file: answer.file };
  if (type === "application/octet-stream") result.headers["Content-Disposition"] = "attachment";
  return result;
}
const policy = (rules: SiteRules, app: string, styles?: string[]) => policyOf(rules.csp, { app, styles, framed: rules.headers["X-Frame-Options"] === "DENY" ? "'none'" : "'self'" });
