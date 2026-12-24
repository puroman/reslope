import { resetPreviewLoad } from "@reslope/ui/comments/preview-load";
import type { HtmlFrameProps } from "@reslope/ui/editor/html-frame";
import { useUi } from "@reslope/ui/runtime";
import { useImperativeHandle, useLayoutEffect, useRef } from "react";

/**
 * Takes the place of `packages/ui/editor/html-frame.tsx`. A `srcDoc` page inherits this page's policy, which stops its scripts,
 * so the frame loads the shipped `desktop-frame.html`, which has a policy of its own, and writes the HTML into itself.
 */
export function HtmlFrame({ html, ref, ...props }: HtmlFrameProps) {
  const { path } = useUi();
  const own = useRef<HTMLIFrameElement>(null);
  useImperativeHandle(ref, () => own.current!, []);
  const address = path("/desktop-frame.html");
  useLayoutEffect(() => {
    const frame = own.current!;
    let sent = false, loads = 0;
    // The HTML goes out once, to the document that was just loaded. Whatever the frame shows later gets nothing from here.
    const send = ({ source, data }: MessageEvent<unknown>) => {
      if (sent || source !== frame.contentWindow || data !== "reslope:frame-ready") return;
      sent = true;
      frame.contentWindow!.postMessage({ frameHtml: html }, "*"); // The frame has no origin that could be named.
    };
    // The first load is the empty document. Only the one after it is the HTML that others wait for.
    const hold = (event: Event) => {
      if (loads++) return;
      event.stopImmediatePropagation();
      resetPreviewLoad(frame);
    };
    resetPreviewLoad(frame);
    window.addEventListener("message", send);
    frame.addEventListener("load", hold, true);
    frame.src = address;
    return () => {
      window.removeEventListener("message", send);
      frame.removeEventListener("load", hold, true);
    };
  }, [html, address]);
  return <iframe {...props} ref={own} />;
}
