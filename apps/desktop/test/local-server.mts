/** Takes the place of the library's server, for the tests of the app's screens. It has a person with two unread replies, and knows nobody without the cookie of its session. */
import { createServer } from "node:http";
import { existsSync, writeSync } from "node:fs";
import { join } from "node:path";
import { answerApi, pathOf, sendJson } from "./server.mts";

const proof = crypto.randomUUID(), cookie = "reslope_session=" + crypto.randomUUID();
const { port } = new URL(process.env.RESLOPE_PUBLIC_URL!);
const server = createServer((request, response) => {
  const path = pathOf(request);
  if (existsSync(join(process.argv[2], "error-500"))) return response.writeHead(500).end("{}");
  if (path === "/api/v1/auth/local-session" && request.headers.authorization === "Bearer " + proof) return response.writeHead(200, { "set-cookie": cookie + "; HttpOnly; Path=/", "content-type": "application/json" }).end(JSON.stringify({ account: { id: "local" } }));
  const known = request.headers.cookie?.includes(cookie);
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
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 700);
});
