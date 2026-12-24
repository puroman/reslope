import { once } from "node:events";
import { createServer, request as forward } from "node:http";
import { apiOwns } from "../../apps/api/src/http/api-paths.ts";

export async function startLocalGateway({ basePath = "", port = 0, onRequest } = {}) {
  let upstreams = {};
  const server = createServer((request, response) => {
    if (request.headers.host !== serverHost || !request.url?.startsWith("/") || /^\/[\\/]/.test(request.url)) {
      response.writeHead(400).end();
      return;
    }
    const { pathname } = new URL(request.url, origin);
    const backend = apiOwns(pathname, basePath) ? "api" : "web";
    const upstream = upstreams[backend];
    if (!upstream) {
      response.writeHead(503).end();
      return;
    }
    onRequest?.({ pathname, backend, accept: request.headers.accept });
    const headers = { ...request.headers, host: serverHost, "x-forwarded-proto": "http",
      "x-forwarded-host": serverHost, "x-real-ip": "127.0.0.1", "x-forwarded-for": "127.0.0.1" };
    delete headers.forwarded;
    const proxy = forward({ hostname: upstream.hostname, port: upstream.port, method: request.method,
      path: request.url, headers }, outgoing => {
      response.writeHead(outgoing.statusCode, outgoing.headers);
      outgoing.on("error", () => response.destroy());
      outgoing.pipe(response);
    });
    proxy.on("error", () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502).end();
    });
    response.once("close", () => proxy.destroy());
    request.pipe(proxy);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const serverHost = `127.0.0.1:${server.address().port}`;
  const origin = "http://" + serverHost;
  return {
    publicUrl: origin + basePath,
    use({ api, web }) { upstreams = { api: new URL(api), web: new URL(web) }; },
    close() {
      return new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}
