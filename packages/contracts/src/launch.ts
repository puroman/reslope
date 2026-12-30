/** A launch address identifies a particular reader on one instance. It grants no access. */
export type LaunchTarget = { server: string; id: string; account: string };
export type LaunchLookup = Pick<LaunchTarget, "id" | "account"> & { slug: string; versionId: string };

/** Allowlisted, local artwork. Never point a launcher at an upload or a signed image URL. */
export const shortcutIcons = ["reslope", "blue", "green"] as const;
export type ShortcutIcon = typeof shortcutIcons[number];
export const shortcutTiles: Record<ShortcutIcon, string> = { reslope: "#18171a", blue: "#2563eb", green: "#15803d" };
export const shortcutInk = "#ffffff";

/** Hashed locally and on the server to match accounts without putting a user id in a URL. */
export const launchIdentity = (userId: string, id: string) => JSON.stringify(["reslope.launch.v1", userId, id]);

/** The identifier is a local index, never an address supplied by the caller. */
export function localLaunchKey(text: string, scheme: "dev.reslope.desktop" | "dev.reslope.app") {
  const start = scheme + ":/launch/";
  const key = text.startsWith(start) && text.slice(start.length);
  return key && /^[0-9a-f]{32}$/.test(key) ? key : null;
}

const part = /^[A-Za-z0-9_-]{1,100}$/;
const binding = /^[a-f0-9]{64}$/;

function launchPath({ id, account }: Pick<LaunchTarget, "id" | "account">) {
  if (typeof id !== "string" || typeof account !== "string" || !part.test(id) || !binding.test(account)) {
    throw new Error("Invalid shortcut address");
  }
  return "/launch/" + id + "/" + account;
}

/** The connection must already be trusted by the calling client, including its HTTP policy. */
export function launchUrl(target: LaunchTarget) {
  const url = target.server + launchPath(target);
  if (parseLaunchUrl(url)?.server !== target.server) throw new Error("Invalid shortcut server");
  return url;
}

export function parseLaunchUrl(text: string): LaunchTarget | null {
  if (typeof text !== "string" || text.length > 4096 || !/^https?:\/\//.test(text) ||
    text.endsWith("?") || /[\\#\u0000-\u0020\u007f]/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.href !== text || /%(?:2f|5c|25|00)/i.test(url.pathname)) return null;
    if (url.search && !/^\?icon=(?:reslope|green|blue)$/.test(url.search)) return null;
    const match = /^((?:\/[^/]+)*)\/launch\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (!match || !part.test(match[2]) || !binding.test(match[3])) return null;
    if (/[\u0000-\u001f\u007f\\?#]/.test(decodeURIComponent(match[1]))) return null;
    return { server: url.origin + match[1], id: match[2], account: match[3] };
  } catch { return null; }
}

export function lookupPath(target: Pick<LaunchTarget, "id" | "account">) {
  return "/api/v1" + launchPath(target);
}

export function ticketPath(slug: string) {
  if (typeof slug !== "string" || !part.test(slug)) throw new Error("Invalid artifact address");
  return "/api/v1/artifacts/" + slug + "/launch";
}

export function readLaunchLookup(value: unknown, expected?: Pick<LaunchTarget, "id" | "account">): LaunchLookup | null {
  if (!value || typeof value !== "object") return null;
  const { id, account, slug, versionId } = value as Partial<LaunchLookup>;
  if (typeof id !== "string" || !part.test(id) || typeof account !== "string" || !binding.test(account) ||
      typeof slug !== "string" || !part.test(slug) || typeof versionId !== "string" || !part.test(versionId)) return null;
  if (expected && (expected.id !== id || expected.account !== account)) return null;
  return { id, account, slug, versionId };
}
