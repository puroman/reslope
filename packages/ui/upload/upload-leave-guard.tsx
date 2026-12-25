import { useEffect, useRef, useState } from "react";
import type { Translator } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import ConfirmDialog from "../confirm-dialog";
import { smallText } from "../design/overlay";

interface NavigateEvent extends Event {
  destination: { url: string; key: string };
  navigationType: "push" | "replace" | "reload" | "traverse";
  hashChange: boolean;
  downloadRequest?: string | null;
}
type Navigation = EventTarget & { traverseTo(key: string): { finished: Promise<unknown> } };

/** Another view of the same page keeps the upload. A link that loads the page again is caught as a reload. */
const staysHere = ({ origin, pathname }: { origin: string; pathname: string }) => origin === location.origin && pathname === location.pathname;

/** While an upload is active, leaving the page needs a confirmation. */
export function useUploadLeaveGuard(active: boolean, resumable: boolean, t: Translator) {
  const released = useRef(false);
  const [leaving, setLeaving] = useState<{ go: () => unknown } | null>(null);
  useEffect(() => {
    if (!active) return;
    released.current = false;
    const listening = new AbortController(), { signal } = listening;
    const { navigation } = window as unknown as { navigation?: Navigation };
    const hold = (event: Event, go: () => unknown) => { event.preventDefault(); setLeaving({ go }); };

    // Closing and reloading. Only the browser can ask there.
    window.addEventListener("beforeunload", event => {
      if (released.current) return;
      event.preventDefault();
      event.returnValue = "";
    }, { signal });

    // Links, before the router sees them. Browsers without the Navigation API have only this.
    document.addEventListener("click", event => {
      if (released.current || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.download || !["", "_self"].includes(link.target) || !/^https?:$/.test(link.protocol)) return;
      if (staysHere(link)) return;
      event.stopPropagation();
      hold(event, () => location.assign(link.href));
    }, { capture: true, signal });

    // The back button and scripts.
    navigation?.addEventListener("navigate", event => {
      const { cancelable, hashChange, downloadRequest, navigationType, destination: { url, key } } = event as NavigateEvent;
      if (released.current || !cancelable || hashChange || downloadRequest != null || navigationType === "reload" || !/^https?:/.test(url) || staysHere(new URL(url))) return;
      hold(event, () => navigationType === "traverse" ? navigation.traverseTo(key).finished
        : navigationType === "replace" ? location.replace(url) : location.assign(url));
    }, { signal });
    return () => { listening.abort(); setLeaving(null); };
  }, [active]);

  const message = resumable
    ? t("Leaving will interrupt this upload. Return in this browser and select the same file to resume.")
    : t("Leaving will interrupt this upload. Keep this page open until submission is confirmed.");
  return {
    release() { released.current = true; },
    hint: active && <p className={cn("upload-leave-hint m-0 text-(--color-text-secondary)", smallText)}>{message}</p>,
    dialog: active && leaving && <ConfirmDialog title={t("Leave before uploading finishes?")} body={message} cancelPrimary
      cancelLabel={t("Continue uploading")} confirmLabel={t("Leave page")} onClose={() => setLeaving(null)}
      onConfirm={async () => {
        released.current = true;
        try { await leaving.go(); } catch (error) { released.current = false; throw error; }
      }} />,
  };
}
