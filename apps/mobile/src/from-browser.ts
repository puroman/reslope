import { accountsFor, readLink, type BrowserLink } from "@reslope/connections/browser-link";
import { dismissBrowser } from "expo-web-browser";
import { Platform } from "react-native";
import { connections } from "@/connections";
import type { LinkedDiscussion } from "@/data";

/** "Open in the app" on a page in the phone's browser. `text` is the link again, made from the checked parts: as it came it can hold the key of a share link. */
export interface FromBrowser { link: BrowserLink; text: string; slug: string; version?: string; discussion?: LinkedDiscussion; /** The person has just added its server, for this link. */ added: boolean }

type Take = (link: FromBrowser) => void;
/** The first link comes before the app has a page. */
let waiting: FromBrowser | undefined, take: Take = link => { waiting = link; };
/** What a start of the page named last, and the last link that was taken. */
let first: string | undefined, last: string | undefined;

export function listenForLinks(listener: Take) {
  const before = take;
  take = listener;
  if (waiting) take(waiting);
  waiting = undefined;
  return () => { take = before; };
}

function checked(text: string) {
  const incoming = /^https:\/\//i.test(text) ? "dev.reslope.app:/open?" + new URLSearchParams({ url: text }) : text;
  const link = readLink(incoming, "dev.reslope.app");
  return link && { link, text: `dev.reslope.app:/open?url=${encodeURIComponent(link.address)}${link.account ? `&account=${encodeURIComponent(link.account)}` : ""}` };
}

/** Takes a link, if it is one of ours. */
export function takeLink(text: string, added = false) {
  const link = checked(text);
  if (!link) return;
  last = link.text;
  const { pathname, searchParams } = new URL(link.link.address);
  const thread = searchParams.get("thread") ?? undefined, comments = searchParams.get("comments") ?? undefined;
  const message = thread && searchParams.get("message");
  const discussion = thread || comments ? { ...(thread && { thread }), ...(message && { message }), ...(comments && { comments }) } : undefined;
  take({ ...link, discussion, slug: pathname.split("/").at(-1)!, version: searchParams.get("version") ?? undefined, added });
}

/** The link that the page starts with. Android names it again when it draws the app anew, for example after another text size, also if other links
    came since then. Another one is new: the app's window was closed, and its JavaScript went on. */
export function takeFirstLink(text: string) {
  const link = checked(text)?.text;
  if (link && link !== first && link !== last) takeLink(link);
  first = link;
}

/** "Open in the app" can be in the browser that the app has opened over itself. On an iPhone nothing can come over that, and nothing else until it is gone.
    Without one the system refuses, or never answers if its window went by itself. The window of a sign-in is another one. */
export const closeBrowser = async () => { if (Platform.OS === "ios") try { await Promise.race([dismissBrowser(), new Promise(done => setTimeout(done, 1500))]); } catch { /* Then it stays, as it was. */ } };

type Shows = (library: string, slug: string, version?: string) => boolean;
let shows: Shows | undefined;
/** The artifact's page that is on top says what it shows, until it is not any more. */
export function onTop(says: Shows) {
  shows = says;
  return () => { if (shows === says) shows = undefined; };
}
export const isOnTop: Shows = (...what) => shows?.(...what) ?? false;

/** A browser hint must never skip the account chooser on the phone. */
export const accountsOf = async ({ link }: FromBrowser) => accountsFor({ ...link, account: undefined }, await connections.list()).map(({ id }) => id);
