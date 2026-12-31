import { translator } from "./i18n";

const t = translator("en");

// A network-only worker scoped to /launch/. A cold start without a connection
// gets a retry link even when the app bundle itself cannot be downloaded.
export const launchWorker = `
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reslope</title>' +
    '<main><h1>${t("You’re offline")}</h1><p>${t("Reconnect to check access to this shortcut.")}</p>' +
    '<a href="">${t("Try again")}</a></main></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer" } }
  )));
});
`;
