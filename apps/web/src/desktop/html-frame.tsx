import { resetPreviewLoad } from "@reslope/ui/comments/preview-load";
import type { HtmlFrameProps } from "@reslope/ui/editor/html-frame";
import { useUi } from "@reslope/ui/runtime";
import { useImperativeHandle, useLayoutEffect, useRef } from "react";

/**
 * Takes the place of `packages/ui/editor/html-frame.tsx`. A `srcDoc` page inherits this page's policy, which stops its scripts,
 * so the frame loads the shipped `desktop-frame.html`, which has a policy of its own, and writes the HTML into itself.
 *
 * SECURITY: other HTML gets another element. The window of the old one is gone then, so what ran in it cannot ask for the new HTML.
 */
export function HtmlFrame(props: HtmlFrameProps) {
  return <OneHtmlFrame key={props.html} {...props} />;
}

function OneHtmlFrame({ html, ref, ...props }: HtmlFrameProps) {
  const { path } = useUi();
  const own = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    const frame = own.current!;
    // Only the empty document can be the first to ask, and the HTML goes out once.
    const send = ({ source, data }: MessageEvent<unknown>) => {
      if (source !== frame.contentWindow || data !== "reslope:frame-ready") return;
      window.removeEventListener("message", send);
      frame.contentWindow!.postMessage({ frameHtml: html }, "*"); // The frame has no origin that could be named.
    };
    // The first load is the empty document. Only the one after it is the HTML that others wait for.
    const hold = (event: Event) => {
      event.stopImmediatePropagation();
      resetPreviewLoad(frame);
    };
    window.addEventListener("message", send);
    frame.addEventListener("load", hold, { capture: true, once: true });
    return () => {
      window.removeEventListener("message", send);
      frame.removeEventListener("load", hold, true);
    };
  }, [html]);
  useImperativeHandle(ref, () => own.current!, []);
  return <iframe {...props} ref={own} src={path("/desktop-frame.html")} />;
}
