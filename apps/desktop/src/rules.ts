import type { Connection } from "@reslope/connections";

/** Uploaded pages run inside the window, so a rule must hold for any address a hostile page can write. */
function parse(address: string) {
  try { return new URL(address); } catch { return null; }
}

/** A name on the internet. IP addresses and names that belong to this computer or its network are not. */
function publicName(hostname: string) {
  const name = hostname.replace(/\.$/, "");
  // URL turns every spelling of an IPv4 address, such as 0x7f.1, into four decimal numbers.
  return name.includes(".") && !/^[\d.]+$/.test(name) && !name.startsWith("[")
    && !/\.(localhost|local|internal|home\.arpa)$/.test(name);
}

function ownAddress(url: URL, origin: string) {
  return ["http:", "https:", "ws:", "wss:"].includes(url.protocol) && url.origin.replace(/^ws/, "http") === origin;
}

/**
 * Rule A: what a page may load. Encryption is required outside the server, because a public name can point at
 * this computer, and a local program has no certificate for it.
 */
export function mayRequest(address: string, origin: string) {
  const url = parse(address);
  if (!url) return false;
  // These never leave the page. The developer tools load their own interface.
  if (["about:", "blob:", "data:", "devtools:"].includes(url.protocol)) return true;
  return ownAddress(url, origin) || (["https:", "wss:"].includes(url.protocol) && publicName(url.hostname));
}

/**
 * Rule B: where a frame may go. The window stays on the server, and so does a frame that shows one of its pages.
 * Other frames are embeds inside an uploaded page, such as a video, and follow rule A.
 */
export function mayNavigate(address: string, origin: string, frame: { main: boolean; address: string }) {
  const url = parse(address);
  if (!url) return false;
  if (ownAddress(url, origin)) return true;
  const current = parse(frame.address);
  return !frame.main && !(current && ownAddress(current, origin)) && mayRequest(address, origin);
}

/** Rule B: links that the system browser may open instead. */
export function opensInBrowser(address: string) {
  const url = parse(address);
  return !!url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && publicName(url.hostname);
}

/**
 * Rule D: every permission is refused except the two that the server's own pages use, to copy a link and to fill the
 * screen. An uploaded page never has the server's origin, even when it is alone in the window.
 */
export function mayUse(permission: string, page: { main: boolean; origin: string }, origin: string) {
  return page.main && page.origin === origin && ["clipboard-sanitized-write", "fullscreen"].includes(permission);
}

/** The browser session of a connection. Its id is made by the connection list and never contains typed text. */
export function partition({ id }: Pick<Connection, "id">) {
  return "connection-" + id;
}
