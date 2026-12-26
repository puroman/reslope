import { useLayoutEffect, useState, type RefObject } from "react";

/** Every page of an artifact speaks before its own content runs. Other files, such as a video or a text, never do. */
const isPage = (file = "") => /(^|\/)[^./]*$|\.html?$/i.test(file);

/**
 * Whether the artifact's page did not arrive: "missing" when the server says that there is none. Three signs have to agree,
 * because a page may be slow or silent: the frame finished loading, nothing in it ever spoke, and its address refuses or
 * does not answer a second request. A server that does not know HEAD has not refused the page.
 * Call it before the frame gets its address.
 */
export function useLostPreview(frameRef: RefObject<HTMLIFrameElement | null>, frameKey: string, src: string, file?: string) {
  const [lost, setLost] = useState<{ key: string; how: "missing" | "failed" }>();
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || !isPage(file)) return;
    const ended = new AbortController(), { signal } = ended;
    let spoke = false;
    window.addEventListener("message", ({ source }) => {
      if (!source || source !== frame.contentWindow || spoke) return;
      spoke = true;
      setLost(undefined);
    }, { signal });
    frame.addEventListener("load", async () => {
      if (spoke) return;
      const { ok, status } = await fetch(src, { method: "HEAD", cache: "no-store", signal }).catch(() => ({ ok: false, status: 0 }));
      if (!ok && status !== 405 && status !== 501 && !spoke && !signal.aborted) setLost({ key: frameKey, how: status === 404 ? "missing" : "failed" });
    }, { signal });
    return () => ended.abort();
  }, [frameRef, frameKey, src, file]);
  return lost?.key === frameKey ? lost.how : undefined;
}
