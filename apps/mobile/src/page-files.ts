import { savedFile } from "@reslope/contracts/package-contract";
import { web } from "./web-address";

// On a page of an uploaded folder a link with `download` offers one of its files. The server's script tells that to the page around it. A page that is
// opened by itself has none, and no way to the app: a script of the app keeps the address there, and the app fetches it after a tap.
// The page can do with this what it likes, so `offered` checks what comes.

/** Only for a page of a folder from a server that can send one file, which its scripts show. Comes to a text if it is one. As in the server's script, the page's own
    handlers go first. A click that they stop on its way goes on as if this were not here. */
export const watchOffers = `try{(()=>{const parts=[...document.querySelectorAll("script[data-artifact-bootstrap]")].map(({text})=>text);if(!["artifact:package-location","artifact:file-download"].every(word=>parts.some(part=>part.includes(word))))return;if(!window.reslopeOffer){const offer=window.reslopeOffer={};window.addEventListener("click",event=>{const link=event.composedPath().find(node=>node instanceof Element&&/^(a|area)$/i.test(node.tagName)&&node.hasAttribute("href"));if(event.defaultPrevented||event.altKey||event.button||!link?.hasAttribute("download")||link.origin!==location.origin||!/\\/api\\/preview\\/[^/]+\\/./.test(link.pathname))return;event.preventDefault();offer.file=link.origin+link.pathname;offer.at=Date.now()})}return'{"files":true}'})()}catch{}`;

/** Comes to a text only if the page has just offered a file. */
export const fetchOffer = `try{(offer=>{const{file,at}=offer;delete offer.file;if(typeof file==="string"&&file.length<=20000&&Date.now()-at<2000)return JSON.stringify({file})})(window.reslopeOffer)}catch{}`;

/** What these two came to: `true` for a page that can offer files, and the path of a file in one of these folders. Nothing if it is anything else. */
export function offered(said: unknown, folders: string[]): true | string | undefined {
  const { files, file } = Object(said), link = typeof file === "string" ? web(file) : undefined, folder = link && folders.find(each => link.href.startsWith(each));
  if (files === true) return true;
  if (!link || !folder) return;
  try { return savedFile(decodeURIComponent(link.pathname.slice(new URL(folder).pathname.length))) ?? undefined; } catch { return; }
}
