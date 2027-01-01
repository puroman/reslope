import { AppWindow } from "lucide-react";
import { linkedComment } from "@reslope/ui/comments/core/placement";
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocalJson, writeLocal } from "@reslope/ui/local-store";
import { cn } from "@reslope/ui/cn";
import { DocumentContext } from "./document";
import { mobileHandoff } from "./mobile-handoff";
import { Button, MenuLinkItem, overlaySurface } from "@reslope/ui/design";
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

const subscribe = () => () => {};
const onPhone = () => window.top === window.self && (/Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** The server reads the HttpOnly marker. It tells us only whether to try once on arrival. */
export function MobileHandoff({ slug, account, connected }: { slug: string; account?: string | null; connected?: boolean }) {
  const server = useContext(DocumentContext)?.publicBase;
  const phone = useSyncExternalStore(subscribe, onPhone, () => false);
  if (!phone || !server) return null;
  return <Offer server={server} slug={slug} account={account ?? undefined} connected={connected} />;
}

function Offer({ server, slug, account, connected }: { server: string; slug: string; account?: string; connected?: boolean }) {
  const { t } = useUi(), tried = useRef(false);
  const preference = "reslope:stay-in-browser:" + server;
  const automatic = useLocalJson(preference, value => value !== "1", true);
  // Capture the arrival before the reader updates the address as comments open and close.
  const [link, setLink] = useState(() => mobileHandoff(new URL(location.href), server, slug, account));
  useEffect(() => {
    if (!connected || !link || tried.current) return;
    // Changing the preference affects the next visit, never the page under the button.
    tried.current = true;
    if (automatic) location.assign(link);
  }, [automatic, connected, link]);
  if (!link) return null;
  return <aside aria-label={t("Open in the app")} className={cn(overlaySurface, "fixed inset-x-3 bottom-[max(--spacing(4),env(safe-area-inset-bottom))] z-(--layer-toast) mx-auto grid max-w-sm gap-2 p-3")}>
    <Button variant="primary" onClick={() => location.assign(link)}>{t("Open in the app")}</Button>
    <Button onClick={() => setLink(null)}>{t("Continue in browser")}</Button>
    {connected && <Button variant="ghost" onClick={() => writeLocal(preference, automatic ? "1" : null)}>
      {automatic ? t("Turn off automatic opening") : t("Turn on automatic opening")}
    </Button>}
  </aside>;
}
