import type { PublicInstance } from "@reslope/contracts/instance";
import { instanceIcons } from "@reslope/contracts/icons";
import { instanceStyles } from "@reslope/contracts/look";
import tokens from "@reslope/ui/design/tokens.min.css?raw";
import { translator } from "./i18n";

const t = translator("en");

// Only trusted, compiled reader code travels with the worker. No navigation, API or preview is cached.
// The srcdoc inherits this CSP as well as its own opaque iframe sandbox.
export function launchWorker(reader: string, instance?: PublicInstance) {
  const styles = instanceStyles(instance);
  const name = (instance?.displayName ?? "Reslope").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const icon = instance?.mark ? `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(instanceIcons({ ...instance, mark: instance.mark }).iconSvg)}">` : "";
  const shell = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title>${icon}
    <style>${tokens}</style>${styles ? `<style>${styles}</style>` : ""}
    <style>body{margin:0;display:flex;flex-direction:column;height:100dvh;font:var(--type-base);background:var(--background);color:var(--foreground)}
    a{color:inherit}button{background:var(--primary);color:var(--primary-foreground)}:focus-visible{outline-color:var(--ring)}
    main{padding:1rem}h1,p{margin:0 0 .5rem}input,button{font:inherit;padding:.5rem}form{margin-bottom:1rem}
    iframe{flex:1;border:0}body:has(iframe) h1{display:none}</style>
    <body><main><h1>${t("You’re offline")}</h1><p role="status">${t("Reconnect to check access to this shortcut.")}</p>
    <a href="">${t("Try again")}</a></main><script>${reader.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  return `
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.mode !== "navigate" || request.destination !== "document" || request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(request).catch(() => new Response(${JSON.stringify(shell)},
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer" } }
  )));
});
`;
}
