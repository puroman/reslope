/**
 * Takes the place of the library's server, for the tests of the app's screens. It has a person with two unread replies, and knows nobody without the cookie of its session.
 * With a file `upstream`, a real server answers in its place, for the person whose id and cookie are in that file.
 */
import { createServer, request as forward } from "node:http";
import { existsSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { answerApi, pathOf, sendJson } from "./server.mts";

const proof = crypto.randomUUID(), cookie = "reslope_session=" + crypto.randomUUID();
const { port } = new URL(process.env.RESLOPE_PUBLIC_URL!);
const file = join(process.argv[2], "upstream"), upstream: { address: string; cookie: string; id: string } | null = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
/** With a file `hold-who`, the question who is signed in waits here until the server ends, and `asked-who` says that it has come. */
const held: (() => void)[] = [];
const server = createServer((request, response) => {
  const path = pathOf(request);
  if (existsSync(join(process.argv[2], "error-500"))) return response.writeHead(500).end("{}");
  if (path === "/api/v1/auth/local-session" && request.headers.authorization === "Bearer " + proof) return response.writeHead(200, { "set-cookie": cookie + "; HttpOnly; Path=/", "content-type": "application/json" }).end(JSON.stringify({ account: { id: upstream?.id ?? "local" } }));
  const known = request.headers.cookie?.includes(cookie);
  if (upstream) {
    const { cookie: _cookie, origin, ...headers } = request.headers;
    const passed = forward(upstream.address + request.url, { method: request.method, headers: { ...headers, host: new URL(upstream.address).host, ...origin && { origin: upstream.address }, ...known && { cookie: upstream.cookie } } },
      answer => answer.pipe(response.writeHead(answer.statusCode!, answer.headers)));
    passed.on("error", () => response.destroy());
    response.once("close", () => passed.destroy());
    return request.pipe(passed);
  }
  if (path === "/api/v1/auth/me" && existsSync(join(process.argv[2], "hold-who"))) {
    response.setHeader("connection", "close");
    held.push(() => sendJson(response, answerApi("Library", [], path, { id: "local", name: "Local", email: "" })));
    return writeFileSync(join(process.argv[2], "asked-who"), "");
  }
  if (path === "/api/v1/notifications") return sendJson(response, known ? { items: [{}, {}], nextCursor: null } : { status: 401 });
  // The interface loads its page again when the feed of a person who is there is refused.
  sendJson(response, answerApi("Library", ["first"], known && path === "/api/v1/feed" ? "/api/v1/explore" : path, known ? { id: "local", name: "Local", email: "" } : null));
});
server.listen(Number(port), "127.0.0.1", () => writeSync(3, JSON.stringify({ proof }) + "\n"));
// The app has ended without a word, for example because a test has.
process.stdin.resume().on("end", () => process.exit(0));
process.on("SIGTERM", () => {
  if (!existsSync(join(process.argv[2], "hold-end"))) process.exit(0);
  // Its port is free at once, and it ends later, as the real one can.
  server.close();
  // No connection stays that the next request could take.
  server.closeIdleConnections();
  if (held.length) setTimeout(() => { for (const answer of held) answer(); }, 300);
  else server.closeAllConnections();
  setTimeout(() => process.exit(0), 700);
});
