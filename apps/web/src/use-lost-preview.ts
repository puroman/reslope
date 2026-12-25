import { useLayoutEffect, useState, type RefObject } from "react";

/** Every page of an artifact speaks before its own content runs. Other files, such as a video or a text, never do. */
const isPage = (file = "") => /(^|\/)[^./]*$|\.html?$/i.test(file);

/**
 * Whether the artifact's page did not arrive. Three signs have to agree, because a page may be slow or silent: the frame
 * finished loading, nothing in it ever spoke, and its address refuses or does not answer a second request. A server that
 * does not know HEAD has not refused the page.
 * Call it before the frame gets its address.
 */
export function useLostPreview(frameRef: RefObject<HTMLIFrameElement | null>, frameKey: string, src: string, file?: string) {
  const [lost, setLost] = useState<string>();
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
      const answers = await fetch(src, { method: "HEAD", cache: "no-store", signal }).then(({ ok, status }) => ok || status === 405 || status === 501, () => false);
      if (!answers && !spoke && !signal.aborted) setLost(frameKey);
    }, { signal });
    return () => ended.abort();
  }, [frameRef, frameKey, src, file]);
  return lost === frameKey;
}
