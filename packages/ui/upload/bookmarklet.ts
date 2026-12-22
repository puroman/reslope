// Bookmarklet that publishes the page on screen, such as a local file:// report.
//
// A file page's origin is "null", as are sandboxed frames and data: URLs, so the API must not accept
// it; our own pages cannot read file:// either. So the bookmarklet serialises the rendered DOM and
// posts it to our landing page, which publishes same-origin.

export const BOOKMARKLET_TARGET_PATH = "/publish-from-page";

export const MAX_PAGE_BYTES = 12 * 1024 * 1024;

/**
 * Built as one line for a javascript: URL, so it must not contain "#", which would cut it short.
 * It adds the doctype (outerHTML omits it), checks the size before opening a window, waits for the
 * ready message, posts only to our origin, and reports a timeout, because a page with
 * Cross-Origin-Opener-Policy never receives ready.
 */
export function bookmarkletSource(origin: string): string {
  const say = (text: string) => `alert('${text}')`;
  const script = [
    `var T=${JSON.stringify(origin)},K=document.doctype,H=(K?'<!doctype '+K.name+'>':'')+document.documentElement.outerHTML`,
    `if(new Blob([H]).size>${MAX_PAGE_BYTES})return ${say(`This page is over ${MAX_PAGE_BYTES / 1024 / 1024}MB and cannot be sent. Try dragging the file or the whole folder onto the publishing home page`)}`,
    `var W=window.open(T+'${BOOKMARKLET_TARGET_PATH}','_blank')`,
    `if(!W)return ${say("The browser blocked the popup. Allow it and click again")}`,
    "var s=0",
    "function done(){s=1;window.removeEventListener('message',hear)}",
    "function hear(e){if(e.data&&e.data.__reslopeReady){W.postMessage({__reslopePage:{html:H,title:document.title||'',url:location.href}},new URL(T).origin);done()}}",
    "window.addEventListener('message',hear)",
    `setTimeout(function(){if(!s){done();${say("This website does not allow pages to talk to each other, so it cannot be published from here. Drag the file onto the publishing home page instead")}}},6000)`,
  ];
  return `javascript:(function(){${script.join(";")}})()`;
}
