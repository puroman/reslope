// A real Reslope server from this checkout, with its test identity provider. It has no web interface.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request as forward, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pageFetch } from "../../../test/fixtures/csrf.ts";
import { listen } from "./server.mts";

export interface Call { method: string; path: string; query: string; headers: IncomingHttpHeaders; status?: number; cookies: string[]; body: string; at: number }

export async function startReslope() {
  /** What reached the server, with its answers. `strays` asked for something else than the API. */
  const calls: Call[] = [], strays: string[] = [];
  /** Answers a request in place of the server. */
  let instead: ((path: string, response: ServerResponse, request: IncomingMessage) => boolean) | null = null;
  /** The server gets requests for this address late, and not at all if the app has gone by then. */
  let slow: { path: string; ms: number } | null = null;
  const gateway = createServer(async (request, response) => {
    const url = request.url!, [path, query = ""] = url.split("?");
    if (!/^\/(api|oauth|\.well-known)\//.test(path) || path === "/oauth/authorize") {
      strays.push(url);
      return response.writeHead(503).end();
    }
    const call: Call = { method: request.method!, path, query, headers: request.headers, cookies: [], body: "", at: Date.now() };
    calls.push(call);
    if (instead?.(path, response, request)) return;
    if (slow?.path === path) await new Promise(done => setTimeout(done, slow!.ms));
    if (response.destroyed) return;
    const proxy = forward({ hostname: upstream.hostname, port: upstream.port, method: request.method, path: url,
      headers: { ...request.headers, "x-forwarded-proto": "http", "x-forwarded-host": request.headers.host, "x-real-ip": "127.0.0.1", "x-forwarded-for": "127.0.0.1" } }, answer => {
      call.status = answer.statusCode;
      call.cookies = answer.headers["set-cookie"] ?? [];
      response.writeHead(answer.statusCode!, answer.headers);
      if (path.startsWith("/oauth/") || path.startsWith("/api/v1/auth/")) answer.on("data", part => { call.body += part; });
      answer.on("error", () => response.destroy());
      answer.pipe(response);
    });
    proxy.on("error", () => response.destroy());
    response.once("close", () => proxy.destroy());
    request.pipe(proxy);
  });
  const address = await listen(gateway);
  const api = spawn(process.execPath, [join(import.meta.dirname, "../../../scripts/migration/test-server.mjs")],
    { env: { ...process.env, RESLOPE_PUBLIC_URL: address }, stdio: ["pipe", "pipe", "inherit"] });
  const exit = once(api, "exit");
  const [base] = await Promise.race([once(createInterface(api.stdout), "line"), exit.then(() => { throw new Error("The server did not start"); })]) as [string];
  const upstream = new URL(base);

  /** A person's own browser, which has nothing to do with the app. It keeps cookies and follows no redirect by itself. */
  function browser(account: "owner" | "collaborator") {
    const jar = new Map<string, string>(), asPage = pageFetch();
    async function open(url: string, init: RequestInit = {}) {
      const answer = await asPage(url, { ...init, redirect: "manual", headers: { ...init.headers, cookie: [...jar].map(pair => pair.join("=")).join("; ") } });
      for (const line of answer.headers.getSetCookie()) {
        const [name, ...value] = line.split(";")[0].split("=");
        jar.set(name, value.join("="));
      }
      return answer;
    }
    async function signIn(url: string) {
      const provided = (await open(url)).headers.get("location")!;
      const flow = (await (await fetch(provided)).text()).match(/name="flow" value="([\w-]+)"/)![1];
      const chosen = await fetch(provided, { method: "POST", redirect: "manual", body: new URLSearchParams({ flow, account }) });
      const back = await open(chosen.headers.get("location")!);
      return new URL(back.headers.get("location")!, address).href;
    }
    return {
      signIn: () => signIn(address + "/api/auth/login?return_to=/"),
      /** The session cookie of this browser. */
      session: () => jar.get("reslope_session")!,
      /** Opens the address that the app sent the browser to, signs in, answers the approval page and returns where the browser goes then. */
      async approve(start: string, decision: "allow" | "deny" = "allow") {
        let at = new URL(start);
        if (at.pathname === "/api/auth/login") at = new URL(await signIn(at.href));
        // The page itself asks for this. If nobody is signed in, it sends the browser to the login.
        const page = async () => (await open(address + "/api/v1/oauth/authorize" + at.search)).json();
        let shown = await page();
        if (shown.kind === "login") {
          await signIn(address + "/api/auth/login?return_to=" + encodeURIComponent(shown.returnTo));
          shown = await page();
        }
        assert.equal(shown.kind, "consent", JSON.stringify(shown));
        const answer = await open(address + "/oauth/decision", { method: "POST", headers: { origin: address }, body: new URLSearchParams({ request: shown.requestId, decision }) });
        assert.equal(answer.status, 303);
        return answer.headers.get("location")!;
      },
      /** The programs that this person let in. */
      connections: async (): Promise<{ id: string }[]> => (await (await open(address + "/api/v1/me/connections")).json()).connections,
      disconnect: async (id: string) => assert.equal((await open(address + "/api/v1/me/connections/" + id, { method: "DELETE", headers: { origin: address } })).status, 200),
    };
  }

  return {
    address, calls, strays, browser,
    answerInstead(answer: typeof instead) { instead = answer; },
    /** Without this no program can reach the server. */
    async reachable(on: boolean) {
      if (on) await once(gateway.listen(Number(new URL(address).port), "127.0.0.1"), "listening");
      else {
        const closed = once(gateway, "close");
        gateway.close();
        gateway.closeAllConnections();
        await closed;
      }
    },
    delay(path: string | null, ms = 0) { slow = path === null ? null : { path, ms }; },
    async stop() {
      api.stdin.end();
      await exit;
      gateway.close();
      gateway.closeAllConnections();
    },
  };
}
