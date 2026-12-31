import type { Connection } from "@reslope/connections";
import { parseLaunchUrl } from "@reslope/contracts/launch";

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
 * Requests under /api/v1 that ask who is signed in, open the session, or work for the account of a code or ticket. The interface sends the first two
 * without its cookie, because everyone gets the same answer, and the server would refuse them with an account.
 */
const forNobody = /^(GET \/(instance|explore)|GET \/auth\/me|POST \/auth\/app-session|POST \/device\/(start|poll)|PUT \/uploads\/[^/]+\/handoff)$/;

function apiCall(method: string, address: string, { origin, base }: Server) {
  const url = parse(address), start = base + "/api/v1/";
  return url && ownAddress(url, origin) && url.pathname.startsWith(start) ? `${method} /${url.pathname.slice(start.length)}` : null;
}

/** Whether the interface has to say which account a request is for, as docs/API.md describes. */
export function namesAccount(method: string, address: string, server: Server) {
  const call = apiCall(method, address, server);
  return !!call && !forNobody.test(call);
}

/** Whether the person has to be signed in before the interface sends this. */
export const wantsSession = (method: string, address: string, server: Server) =>
  !isSignOut(method, address, server) && (namesAccount(method, address, server) || apiCall(method, address, server) === "GET /auth/me");

export const isSignOut = (method: string, address: string, server: Server) => apiCall(method, address, server) === "POST /auth/logout";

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

/** The artifact that the interface names when it asks for the window about Get and Send. It says nothing else, and the app looks up the rest itself. */
export function movedArtifact(address: string) {
  const slug = parse(address)?.searchParams.get("artifact") ?? "";
  return /^[\w-]{1,100}$/.test(slug) ? slug : null;
}

/** The artifact that the interface has just read for its reader: when the person opens it, and after each new version, whoever made it. */
export function readArtifact(method: string, address: string, server: Server) {
  const slug = /^GET \/artifacts\/([\w-]{1,100})$/.exec(apiCall(method, address, server) ?? "")?.[1];
  return slug && parse(address)!.searchParams.get("controls") === "reader" ? slug : null;
}

/** The only pages of the server that the browser shows: the guide for agents, and the approval of another program or device. */
const inBrowser = ["/for-agents", "/for-agents/reference", "/oauth/authorize", "/activate"];
/** The path as the interface's router reads it: without slashes at the end, and with encoded letters like plain ones. */
function route(path: string) {
  try { return path.split("/").map(part => decodeURIComponent(part).replaceAll("/", "%2F")).join("/").replace(/\/+$/, ""); } catch { return path; }
}

/**
 * Rule B: what happens when the window itself wants to go somewhere on the server. It never goes there: the app opens a page of the interface from its own files,
 * shows its own screen, or passes the address to the browser.
 */
export function destination(address: string, { origin, base }: Server): "page" | "sign-in" | "switch-account" | "sign-out" | "move" | "shortcut" | "browser" | null {
  const url = parse(address);
  if (!url || url.origin !== origin || url.username || url.password || !(url.pathname + "/").startsWith(base + "/")) return null;
  const path = url.pathname.slice(base.length);
  // The interface also tries this address by itself, without a person.
  if (path === "/api/auth/login") return url.searchParams.has("silent") ? null : url.searchParams.has("switch_account") ? "switch-account" : "sign-in";
  if (path === "/api/desktop/sign-out") return "sign-out";
  if (address === origin + base + "/api/desktop/create-shortcut") return "shortcut";
  if (path === "/api/desktop/move") return movedArtifact(address) ? "move" : null;
  if (/^\/(api|oauth\/decision)(\/|$)/.test(path)) return null;
  return inBrowser.includes(route(path)) ? "browser" : "page";
}

/** Rule B: whether the menu bar may open the address of the window in the browser. The pages for an approval have a code in their address, and a button of their own. */
export const mayOpenPage = (address: string, server: Server) => destination(address, server) === "page";

/** Rule B: links from other servers that open here: the page of an artifact or a collection. Any site can link to one, so it does nothing by itself. */
export const isArtifact = (address: string, server: Server) =>
  destination(address, server) === "page" && /^\/[csv]\/[\w-]+\/?$/.test(new URL(address).pathname.slice(server.base.length));

/** The page of one artifact, also deeper inside it as links in comments lead: its slug, "" behind a shared link or a notification, and null on any other page. */
export function readerSlug(address: string, server: Server) {
  if (parseLaunchUrl(address)?.server === server.origin + server.base) return "";
  const found = destination(address, server) === "page" && /^\/(?:s\/([\w-]+)(\/.*)?|(?:v|notifications)\/[\w-]+\/?)$/.exec(new URL(address).pathname.slice(server.base.length));
  return found ? found[1] ?? "" : null;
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
