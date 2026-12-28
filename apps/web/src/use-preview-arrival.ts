import { useLayoutEffect, useState, type RefObject } from "react";

/** Every page of an artifact speaks before its own content runs. Other files, such as a video or a text, never do. */
export const isPage = (file = "") => /(^|\/)[^./]*$|\.html?$/i.test(file);

/** "missing" when the server says that there is no such page, "failed" for any other answer that is no page. */
export type Arrival = "speaks" | "silent" | "missing" | "failed";

/**
 * How the artifact's page arrived, or undefined while it is on its way. Three signs have to agree that it did not arrive,
 * because a page may be slow or silent: the frame finished loading, nothing in it ever spoke, and its address refuses or
 * does not answer a second request. A server that does not know HEAD has not refused the page.
 * Call it before the frame gets its address.
 */
export function usePreviewArrival(frameRef: RefObject<HTMLIFrameElement | null>, frameKey: string, src: string, file?: string) {
  const [arrival, setArrival] = useState<{ key: string; how: Arrival }>();
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const ended = new AbortController(), { signal } = ended;
    const arrived = (how: Arrival) => { setArrival({ key: frameKey, how }); };
    let spoke = false;
    window.addEventListener("message", ({ source }) => {
      if (!source || source !== frame.contentWindow || spoke) return;
      spoke = true;
      arrived("speaks");
    }, { signal });
    frame.addEventListener("load", async () => {
      if (spoke) return;
      const { ok, status } = isPage(file) ? await fetch(src, { method: "HEAD", cache: "no-store", signal }).catch(() => ({ ok: false, status: 0 })) : { ok: true, status: 200 };
      if (spoke || signal.aborted) return;
      arrived(ok || status === 405 || status === 501 ? "silent" : status === 404 ? "missing" : "failed");
    }, { signal });
    return () => ended.abort();
  }, [frameRef, frameKey, src, file]);
  return arrival?.key === frameKey ? arrival.how : undefined;
}
