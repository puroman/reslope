import { createWebHandler, staticAssetRoutes } from "./dist/server/entry.server.js";

export function startWebServer(options) {
  const serve = createWebHandler(options);
  const server = Bun.serve({
    hostname: process.env.HOST || "127.0.0.1",
    port: Number(process.env.PORT ?? "4300"),
    development: false,
    idleTimeout: 30, // Allow the card-image upstream timeout to respond first.
    routes: process.env.RESLOPE_SITES === "on" ? {} : staticAssetRoutes(options?.basePath),
    fetch(request) {
      const url = new URL(request.url);
      return serve({
        method: request.method,
        url: url.pathname + url.search,
        headers: Object.fromEntries(request.headers),
        encrypted: url.protocol === "https:",
        signal: request.signal,
      });
    },
  });
  const hostname = server.hostname.includes(":") ? `[${server.hostname}]` : server.hostname;
  console.log(`Web listening on http://${hostname}:${server.port}${(options?.basePath ?? process.env.RESLOPE_BASE_PATH) || "/"}`);

  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.stop());
}

if (import.meta.main) startWebServer();
