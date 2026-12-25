import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const path = "/signed-in";

function answer(response: ServerResponse, status: number, html = "") {
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store", connection: "close",
  }).end(html);
}

/**
 * Waits for the browser on a free port that only this computer can reach. Any program here can find the port, so `arrive` has to check what comes.
 * After `close` nothing new is accepted, and the browser still gets the answer it waits for.
 */
export async function listen(page: string, arrive: (returned: string) => Promise<boolean>) {
  let host = "";
  const server = createServer((request, response) => {
    const url = request.url ?? "";
    if (request.method !== "GET" || url.split("?", 1)[0] !== path || request.headers.host !== host) return answer(response, 404);
    arrive("http://" + host + url).then(right => right ? answer(response, 200, page) : answer(response, 404), () => answer(response, 500));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  host = "127.0.0.1:" + (server.address() as AddressInfo).port;
  return { address: "http://" + host + path, close: () => { server.close(); } };
}
