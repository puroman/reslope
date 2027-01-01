import type { Connection } from "./storage";

const longest = 2000, name = /^[\w-]{1,100}$/;

/** "Open in the app" on a page in the browser. Any site and program can make such a link, so nothing in it counts before it is checked here. */
export interface BrowserLink {
  /** Where the server would have to be, for a person who does not have it in the app. */
  server: string;
  /** The artifact, made from the checked parts. */
  address: string;
  /** Who was signed in on the page. It only chooses among accounts of this server. */
  account?: string;
}

/** `scheme` is the one that the app has registered, without the colon. */
export function readLink(text: string, scheme: string): BrowserLink | null {
  if (text.length > longest) return null;
  let link: URL, page: URL;
  try {
    link = new URL(text);
    page = new URL(link.searchParams.get("url") ?? "");
  } catch { return null; }
  if (link.protocol !== scheme + ":" || link.pathname !== "/open" || link.host || !["http:", "https:"].includes(page.protocol) || page.username || page.password) return null;
  // The library on this computer has a name like this, and the browser never shows it.
  if (/(^|\.)localhost\.?$/.test(page.hostname)) return null;
  const [, base, artifact] = /^((?:\/[^/]+)*)\/s\/([^/]+)\/?$/.exec(page.pathname) ?? [];
  if (!artifact || !name.test(artifact)) return null;
  if (scheme === "dev.reslope.app") {
    const raw = link.searchParams.get("url")!;
    if (!text.startsWith("dev.reslope.app:/open?") || link.searchParams.getAll("url").length !== 1 ||
        page.searchParams.has("collection") || page.searchParams.has("browser") ||
        page.protocol !== "https:" || !/^https:\/\/[^/]+\//i.test(raw) || /[\\\s]/.test(raw) ||
        raw.split(/[?#]/)[0].replace(/^https:\/\/[^/]+/i, "") !== page.pathname ||
        /\/(v|c)(\/|$)|%2f|%5c/i.test(base)) return null;
    for (const params of [page.searchParams, new URLSearchParams(page.hash.slice(1))]) {
      for (const key of params.keys()) if (/^(t|edit|edit[_-]?token)$/i.test(key)) return null;
    }
  }
  const address = new URL(page.origin + base + "/s/" + artifact);
  for (const key of ["version", "comments", "thread", "message"]) {
    const value = page.searchParams.get(key);
    if (value && name.test(value)) address.searchParams.set(key, value);
  }
  // As the browser has it while a discussion is open.
  const comment = new URLSearchParams(page.hash.slice(1)).get("comment");
  if (comment && name.test(comment)) address.searchParams.set("thread", comment);
  const account = link.searchParams.get("account");
  return { server: page.origin + base, address: address.href, account: account && account.length <= 200 ? account : undefined };
}

/** The connections that the link can open with: all accounts of this server, or the one that it names. */
export function accountsFor(link: BrowserLink, connections: Connection[]) {
  const all = connections.filter(({ origin, baseUrl }) => origin + new URL(baseUrl).pathname.replace(/\/+$/, "") === link.server);
  const named = link.account && all.find(({ account }) => account.subject === link.account);
  return named ? [named] : all;
}
