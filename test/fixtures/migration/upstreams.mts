import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const shellMediaType = "application/vnd.reslope.shell+json";
const assets: Record<string, [string, string]> = {
  "entry-C1f8g4.js": ["text/javascript", "document.documentElement.dataset.shellReady = 'true';\n"],
  "shell-D3g5b9.css": ["text/css", "body { color: rgb(24, 36, 44); }\n"],
};

function serveWeb(request: IncomingMessage, response: ServerResponse, url: URL) {
  const { pathname } = url;
  const asset = /^.*\/_web\/assets\/([^/]+)$/.exec(pathname)?.[1];
  if (asset) {
    if (!Object.hasOwn(assets, asset)) {
      response.writeHead(404);
      response.end("Asset not found");
      return;
    }
    const [type, body] = assets[asset];
    response.setHeader("content-type", type);
    response.setHeader("cache-control", "public, max-age=31536000, immutable");
    response.end(body);
    return;
  }

  const explore = pathname.endsWith("/explore");
  const page = explore ? "explore" : "home";
  if (request.headers.accept === shellMediaType) {
    response.setHeader("content-type", shellMediaType);
    response.end(JSON.stringify({ page, path: request.url }));
    return;
  }

  const mount = explore ? pathname.slice(0, -"/explore".length) : pathname.replace(/\/$/, "");
  const tags = Object.entries(assets).map(([file, [type]]) => {
    const path = `${mount}/_web/assets/${file}`;
    return type === "text/css" ? `<link rel="stylesheet" href="${path}">` : `<script type="module" src="${path}"></script>`;
  });
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(`<!doctype html><html><head>${tags.join("")}</head><body><h1>Fixture ${page}</h1></body></html>`);
}

function startUpstream(service: string, port: number, host: string) {
  let received = 0;
  return createServer(async (request, response) => {
    const url = new URL(request.url!, "http://fixtures");
    response.setHeader("x-backend", service);
    const protocol = request.headers["x-forwarded-proto"] ?? "";
    response.setHeader("x-observed-proto", protocol);
    response.setHeader("x-observed-real-ip", request.headers["x-real-ip"] ?? "");
    response.setHeader("x-observed-forwarded-for", request.headers["x-forwarded-for"] ?? "");
    const sessionCookie = protocol === "https"
      ? "__Host-stage_fixture=synthetic; Path=/; HttpOnly; Secure"
      : "stage_fixture=synthetic; Path=/; HttpOnly";
    response.setHeader("set-cookie", sessionCookie);
    if (service === "web") {
      serveWeb(request, response, url);
      return;
    }
    if (url.pathname.endsWith("/progress")) {
      response.end(String(received));
      return;
    }
    if (url.pathname.endsWith("/chunk")) {
      received = 0;
      const body: Buffer[] = [];
      for await (const chunk of request) {
        received += chunk.length;
        body.push(chunk);
      }
      response.setHeader("content-type", "application/octet-stream");
      response.end(Buffer.concat(body));
      received = 0;
      return;
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ path: request.url, method: request.method, cookie: request.headers.cookie, range: request.headers.range }));
  }).listen(port, host);
}

for (const [port, service] of [[4301, "api"], [4302, "legacy"], [4303, "web"]] as const) {
  startUpstream(service, port, "0.0.0.0");
}
