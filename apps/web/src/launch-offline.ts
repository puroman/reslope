import { translator } from "./i18n";

const t = translator("en");

// Only trusted, compiled reader code travels with the worker. No navigation, API or preview is cached.
// The srcdoc inherits this CSP as well as its own opaque iframe sandbox.
export function launchWorker(reader: string) {
  const shell = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reslope</title>
    <style>body{margin:0;display:flex;flex-direction:column;height:100dvh;font:1rem system-ui;color-scheme:light dark}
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
