import { AppWindow } from "lucide-react";
import { linkedComment } from "@reslope/ui/comments/core/placement";
import { MenuLinkItem } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";

/** Nobody can download the desktop app yet, so the menu does not offer it. Its first release turns this on. */
const appIsOut = false;

/** Whether the desktop app can be on this computer. An iPad calls itself a Mac, but a Mac has no touch screen. */
export const mayHaveApp = ({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">) =>
  /Macintosh/.test(userAgent) ? maxTouchPoints < 2 : /X11|Wayland/.test(userAgent) && /Linux/.test(userAgent) && !/Android|CrOS/.test(userAgent);

/** The link that the desktop app takes. Another program can read it, so it says no more than what to open, and with which account. */
export function appLink(artifact: string, { search, hash }: Pick<Location, "search" | "hash">, version: string | null | undefined, account: string) {
  const page = new URL(artifact), query = new URLSearchParams(search);
  if (version) page.searchParams.set("version", version);
  for (const [key, value] of [["comments", query.get("comments")], ["thread", linkedComment(hash, search)]] as const) if (value) page.searchParams.set(key, value);
  return "dev.reslope.desktop:/open?" + new URLSearchParams({ url: page.href, account });
}

/** A page cannot know whether the app is installed. Without it, the browser says so or does nothing. */
export function OpenInApp({ slug, version, account }: { slug: string; version?: string | null; account: string }) {
  const { t, path } = useUi();
  if (!appIsOut || import.meta.env.VITE_DESKTOP || !mayHaveApp(navigator)) return null;
  return <MenuLinkItem closeOnClick label={t("Open in the app")} icon={<AppWindow size={16} />}
    href={appLink(location.origin + path("/s/" + encodeURIComponent(slug)), location, version, account)} />;
}
