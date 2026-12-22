import { localPath } from "@reslope/contracts/mount-path";

const URL_KEYS = [
  "$current_url", "$referrer", "$initial_referrer", "$initial_current_url", "$prev_pageview_url",
  "$session_entry_url", "$session_entry_referrer",
];
const PATH_KEYS = ["$pathname", "$initial_pathname", "$prev_pageview_pathname", "$session_entry_pathname"];

export function scrubPath(path: string): string {
  return path.replace(/^\/(v|c)\/[^/]+/, "/$1/:token");
}

export function scrubUrl(href: string, origin: string, basePath = ""): string {
  let url: URL;
  try { url = new URL(href, origin); } catch { return ""; }
  if (url.origin !== origin) return `${url.origin}/`;
  return `${url.origin}${basePath}${scrubPath(localPath(basePath, url.pathname))}`;
}

type Bag = Record<string, unknown> | undefined;
function scrubBag(bag: Bag, origin: string, basePath: string): void {
  if (!bag) return;
  for (const key of URL_KEYS) if (typeof bag[key] === "string" && bag[key] !== "$direct") bag[key] = scrubUrl(bag[key] as string, origin, basePath);
  for (const key of PATH_KEYS) if (typeof bag[key] === "string") bag[key] = basePath + scrubPath(localPath(basePath, bag[key] as string));
  for (const key of Object.keys(bag)) {
    if (/^\$?(initial_|session_entry_)?(utm_|search_engine|search_query|ph_keyword|gclid|fbclid)/.test(key)) delete bag[key];
  }
}

export function scrubEvent<T extends { properties: Record<string, unknown>; $set?: Record<string, unknown>; $set_once?: Record<string, unknown> }>(event: T | null, origin: string, basePath = ""): T | null {
  if (!event) return event;
  scrubBag(event.properties, origin, basePath);
  scrubBag(event.$set, origin, basePath);
  scrubBag(event.$set_once, origin, basePath);
  return event;
}
