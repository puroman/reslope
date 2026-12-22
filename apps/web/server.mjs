import { createWebHandler, createWebServer, staticAssetRoutes } from "./dist/server/entry.server.js";

export function startWebServer(options) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT ?? "4300");
  function ready(address, port) {
    const hostname = address.includes(":") ? `[${address}]` : address;
    console.log(`Web listening on http://${hostname}:${port}${(options?.basePath ?? process.env.RESLOPE_BASE_PATH) || "/"}`);
  }

  let close;
  if (process.versions.bun) {
    const serve = createWebHandler(options);
    const server = Bun.serve({
      hostname: host,
      port,
      development: false,
      idleTimeout: 30, // Allow the card-image upstream timeout to respond first.
      routes: staticAssetRoutes(options?.basePath),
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
    ready(server.hostname, server.port);
    close = () => server.stop();
  } else {
    const server = createWebServer(options);
    server.listen(port, host, () => {
      const address = server.address();
      ready(address.address, address.port);
    });
    close = () => server.close();
  }

  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, close);
}

if (import.meta.main) startWebServer();
