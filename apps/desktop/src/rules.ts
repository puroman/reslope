import type { Connection } from "@reslope/connections";

/** Uploaded pages run inside the window, so a rule must hold for any address a hostile page can write. */
function parse(address: string) {
  try { return new URL(address); } catch { return null; }
}

/** A server as the rules see it. `base` is the path it is mounted at, such as /tools, or empty. */
export interface Server { origin: string; base: string }

export function serverOf({ origin, baseUrl }: Pick<Connection, "origin" | "baseUrl">): Server {
  return { origin, base: new URL(baseUrl).pathname.replace(/\/+$/, "") };
}

const withoutDot = (hostname: string) => hostname.replace(/\.$/, "");

/** A name on the internet, other than the server's own. IP addresses and names that belong to this computer or its network are not. */
function outsideName(hostname: string, origin: string) {
  const name = withoutDot(hostname);
  // URL turns every spelling of an IPv4 address, such as 0x7f.1, into four decimal numbers.
  return name !== withoutDot(new URL(origin).hostname) && name.includes(".") && !/^[\d.]+$/.test(name) && !name.startsWith("[")
    && !/\.(localhost|local|internal|home\.arpa)$/.test(name);
}

function ownAddress(url: URL, origin: string) {
  return ["http:", "https:", "ws:", "wss:"].includes(url.protocol) && url.origin.replace(/^ws/, "http") === origin;
}

/**
 * Rule A: what a page may load. Other ports of the server's computer are not part of the server. Encryption is required outside the server, because a public name can point at
 * this computer, and a local program has no certificate for it.
 */
export function mayRequest(address: string, origin: string) {
  const url = parse(address);
  if (!url) return false;
  // These never leave the page. The developer tools load their own interface.
  if (["about:", "blob:", "data:", "devtools:"].includes(url.protocol)) return true;
  return ownAddress(url, origin) || (["https:", "wss:"].includes(url.protocol) && outsideName(url.hostname, origin));
}

/** An address of the server's API. The server's own web pages are not. */
function isApi(url: URL, { origin, base }: Server) {
  return ownAddress(url, origin) && url.pathname.startsWith(base + "/api/");
}

/** What the interface itself may ask for, besides its own files: the server's API. Uploaded pages follow rule A. */
export function mayInterfaceRequest(address: string, server: Server) {
  const url = parse(address);
  return !!url && (["about:", "blob:", "data:", "devtools:"].includes(url.protocol) || isApi(url, server));
}

/**
 * Rule B: where a frame inside the window may go. A frame that shows an upload stays on the server's API, which never answers with a page of the interface.
 * Other frames are embeds inside an uploaded page, such as a video, and follow rule A.
 */
export function mayNavigate(address: string, server: Server, from: string) {
  const url = parse(address);
  if (!url) return false;
  if (ownAddress(url, server.origin)) return isApi(url, server);
  const current = parse(from);
  return !(current && ownAddress(current, server.origin)) && mayRequest(address, server.origin);
}

/** The only pages of the server that the browser shows: the guide for agents, and the approval of another program or device. */
const inBrowser = ["/for-agents", "/for-agents/reference", "/oauth/authorize", "/activate"];

/**
 * Rule B: what happens when the window itself wants to go somewhere on the server. It never goes there: the app opens a page of the interface from its own files,
 * shows its own screen, or passes the address to the browser.
 */
export function destination(address: string, { origin, base }: Server): "page" | "sign-in" | "browser" | null {
  const url = parse(address);
  if (!url || url.origin !== origin || url.username || url.password || !(url.pathname + "/").startsWith(base + "/")) return null;
  const path = url.pathname.slice(base.length);
  // The interface also tries this address by itself, without a person.
  if (path === "/api/auth/login") return url.searchParams.has("silent") ? null : "sign-in";
  if (/^\/(api|oauth\/decision)(\/|$)/.test(path)) return null;
  return inBrowser.includes(path) && !url.hash ? "browser" : "page";
}

/** Rule B: links that the system browser may open instead. */
export function opensInBrowser(address: string, origin: string) {
  const url = parse(address);
  return !!url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && outsideName(url.hostname, origin);
}

/** Rule B: the end of a click, or Enter or Space. A key that is held down repeats, and counts once. */
export function isPress(input: { type: string; button?: string; key?: string; isAutoRepeat?: boolean }) {
  if (input.type === "mouseUp") return input.button === "left" || input.button === "middle";
  return input.type === "keyDown" && !input.isAutoRepeat && (input.key === "Enter" || input.key === " ");
}

/**
 * Rule D: every permission is refused except the two that the server's own pages use, to copy a link and to fill the
 * screen. An uploaded page never has the server's origin, even when it is alone in the window.
 */
export function mayUse(permission: string, page: { main: boolean; origin: string }, origin: string) {
  return page.main && page.origin === origin && ["clipboard-sanitized-write", "fullscreen"].includes(permission);
}

/** The browser session of a connection. Its id is made by the connection list and never contains typed text. Only a server that stays in the list keeps it between starts. */
export function partition({ id }: Pick<Connection, "id">, kept: boolean) {
  return (kept ? "persist:" : "") + "connection-" + id;
}
