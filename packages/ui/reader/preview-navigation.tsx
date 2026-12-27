import { useEffect, useState, type RefObject } from "react";
import { externalDestination, platformDestination } from "@reslope/contracts/preview-navigation";
import ConfirmDialog from "../confirm-dialog";
import { useUi } from "../runtime";
import { useFrameMessage } from "./frame-message";
import { newTabs } from "./new-tabs";
import { prepareViewerNavigation } from "./viewer-return";

type Destination = { external: true; url: string } | { external: false; path: string; newTab: boolean };
const allow = (frame: HTMLIFrameElement | null) => frame?.contentWindow?.postMessage({ type: "artifact:platform-navigation-enabled" }, "*");
const PLACES: Record<string, string> = { "/me": "your artifacts", "/account": "Settings", "/explore": "Public" };

/** An artifact cannot leave its frame by itself. It names a destination, and the reader asks before going there. */
export default function PreviewNavigation({ frameRef }: { frameRef: RefObject<HTMLIFrameElement | null> }) {
  const { t, path: mounted } = useUi();
  const [destination, setDestination] = useState<Destination>();
  useEffect(() => { allow(frameRef.current); }, [frameRef]);
  useFrameMessage(frameRef, data => {
    if (data.type === "artifact:platform-navigation-ready") allow(frameRef.current);
    const url = data.type === "artifact:external-navigation" && externalDestination(data.url, window.location.origin);
    const path = data.type === "artifact:platform-navigation" && platformDestination(data.path);
    // The question on screen stays the one being answered.
    if (url) setDestination(current => current ?? { external: true, url });
    if (path) setDestination(current => current ?? { external: false, path, newTab: newTabs && data.newTab === true });
  });
  if (!destination) return null;
  const close = () => setDestination(undefined);
  const openTab = (href: string) => { window.open(href, "_blank", "noopener,noreferrer"); };
  if (destination.external) {
    const { url } = destination;
    // The desktop app opens it in the browser, or in the app if it leads to an artifact on another server there.
    return <ConfirmDialog title={t("Open {site}?", { site: new URL(url).host })} body={newTabs ? t("This link leaves the preview and opens in a new tab: {url}", { url }) : t("This link leaves the preview: {url}", { url })}
      confirmLabel={newTabs ? t("Open in a new tab") : t("Open link")} onClose={close} onConfirm={async () => openTab(url)} />;
  }
  const { path, newTab } = destination;
  const title = path.startsWith("/c/") ? t("Open this collection?") : /^\/[sv]\//.test(path) ? t("Open this artifact?")
    : t("Return to {destination}?", { destination: t(PLACES[path] ?? "Home") });
  return <ConfirmDialog title={title} body={t("It opens outside the preview, in your own browser session.")}
    confirmLabel={t(newTab ? "Open in a new tab" : "Continue")} onClose={close}
    onConfirm={async () => {
      const href = mounted(path);
      prepareViewerNavigation(href, false, mounted("/").replace(/\/$/, ""));
      if (newTab) openTab(href);
      else window.location.assign(href);
    }} />;
}
