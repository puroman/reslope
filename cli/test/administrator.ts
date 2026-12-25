import { vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";

type Intercept = (method: string, url: URL) => Response | void;
interface Options { intercept?: Intercept; after?: (method: string, url: URL) => void; token?: string | null; ask?: (question: string) => Promise<string>; stdin?: string }
/** Runs `reslope admin …`, or another group, with the operator token. `intercept` sees each call before the server does, and can answer it. `after` runs when the server has done it, and can throw to lose the answer. */
export function administrator(server: FakeServer, { intercept, after, token = server.state.operatorToken, ask, stdin = "" }: Options = {}, group = "admin") {
  vi.stubEnv("RESLOPE_URL", server.url);
  if (token) vi.stubEnv("RESLOPE_TOKEN", token);
  const send = (async (input: string, init: RequestInit) => {
    const url = new URL(input), reply = intercept?.(init.method!, url) ?? await fetch(input, init);
    after?.(init.method!, url);
    return reply;
  }) as typeof fetch;
  return async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run([group, ...args], { out: line => out.push(line), err: line => err.push(line), stdin: async () => stdin, ask },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
    const json = args.includes("--json");
    return { code, out: out.join("\n"), err: err.join("\n"), value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && code && err.length ? JSON.parse(err.at(-1)!).error : undefined };
  };
}
export const writes = (server: FakeServer) => server.state.requests.filter(request => request.method !== "GET").map(({ method, path }) => method + " " + path.slice("/api/v1/admin/".length));
export const nasty = "Eve\u001b[2J\u009b31m\nroot\u2028";
export const controls = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028]/;
