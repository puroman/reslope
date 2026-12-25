import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Answer = (url: URL) => Response | void;
/** Runs `reslope server info`. `answer` can answer a call instead of the server. */
async function info(base: string, args: string[] = [], answer: Answer = () => {}) {
  const out: string[] = [], err: string[] = [], asked: { url: string; headers: Headers }[] = [];
  const send = (async (input: string, init: RequestInit) => {
    asked.push({ url: String(input), headers: new Headers(init.headers) });
    return answer(new URL(input)) ?? fetch(input, init);
  }) as typeof fetch;
  const code = await run(["--base", base, "server", "info", ...args], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  const json = args.includes("--json");
  return { code, out: out.join("\n"), err: err.join("\n"), asked, value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && err.length ? JSON.parse(err.at(-1)!).error : undefined };
}
const at = (server: FakeServer, path: string, reply: () => Response): Answer => url => url.href === server.url + path ? reply() : undefined;

it("works signed out, shows what the server says of itself, and sends no credential", async ({ server }) => {
  const shown = { baseUrl: server.url, name: "Shelf", version: "0.3.6", signIn: { enabled: true, provider: "google", domains: ["example.com"], guests: true }, features: server.state.features };
  expect(await info(server.url, ["--json"])).toMatchObject({ code: 0, value: shown, err: "" });
  for (const [key, value] of [["RESLOPE_TOKEN", server.token()], ["RESLOPE_SHARE_TOKEN", "share-secret"], ["RESLOPE_TENANT", "tenant_9"]]) vi.stubEnv(key, value);
  const { code, value, asked } = await info(server.url, ["--check", "--json"]);
  expect({ code, value }).toEqual({ code: 0, value: { ...shown, checks: { up: { url: server.url + "/healthz", result: "ok", status: 200 }, ready: { url: server.url + "/readyz", result: "ok", status: 200 } } } });
  expect(asked).toHaveLength(3);
  for (const { headers } of asked) expect([...headers.keys()].filter(name => /authorization|cookie|x-artifact/.test(name))).toEqual([]);
  expect(server.state.requests.every(({ method, auth }) => method === "GET" && auth === null)).toBe(true);
});

it("prints a hostile or missing answer safely", async ({ server }) => {
  const plain = await info(server.url, [], at(server, "/api/v1/instance", () => Response.json({ displayName: nasty, signInEnabled: false, features: [nasty, 5], release: { a: 1 } })));
  expect(plain).toMatchObject({ code: 0, err: "" });
  expect(plain.out).not.toMatch(controls);
  expect(plain.out).toMatch(/\nVersion: not stated\nSign-in: not set up\nFeatures: /);
});

it("--check tells a server that is not ready from an address that is closed to the outside", async ({ server }) => {
  const unavailable = () => Response.json({ status: "unavailable" }, { status: 503 });
  const down = await info(server.url, ["--check", "--json"], at(server, "/readyz", unavailable));
  expect(down).toMatchObject({ code: 1, value: { name: "Shelf", checks: { up: { result: "ok" }, ready: { result: "failed", status: 503 } } }, error: { code: "not_ready", message: `The server is not ready: ${server.url}/readyz answers with HTTP 503.` } });
  expect(await info(server.url, ["--check"], at(server, "/healthz", unavailable))).toMatchObject({ code: 1, out: expect.stringMatching(/\nReady: yes$/), err: expect.stringContaining("is not up: " + server.url + "/healthz") });
  const page = () => new Response("<html>Shelf</html>", { headers: { "content-type": "text/html" } });
  for (const closed of [page, () => new Response("", { status: 404 }), () => new Response("", { status: 403 }), () => new Response("", { status: 302, headers: { location: "https://login.example/" } }), () => Response.json({ status: "fine" }), () => { throw new TypeError("refused"); }]) {
    const { code, value, error, asked } = await info(server.url, ["--check", "--json"], at(server, "/readyz", closed));
    expect({ code, value, error }).toMatchObject({ code: 1, value: { checks: { up: { result: "ok" }, ready: { result: "unreachable" } } }, error: { code: "not_reachable", message: expect.stringContaining("/readyz is not reachable from here") } });
    expect(error.message).not.toMatch(/not ready|not up/);
    expect(asked).toHaveLength(3);
  }
});

it("a base address with a path has its health checks at the root", async ({ server }) => {
  const base = server.url + "/reslope", { code, value } = await info(base, ["--check", "--json"], at(server, "/reslope/api/v1/instance", () => Response.json({ displayName: "Mounted", release: "0.3.6" })));
  expect({ code, value }).toMatchObject({ code: 0, value: { baseUrl: base, name: "Mounted", features: [], checks: { up: { url: server.url + "/healthz" }, ready: { url: server.url + "/readyz", result: "ok" } } } });
});

it("an address without a Reslope server fails once, and still names the checks that failed", async ({ server }) => {
  for (const reply of [() => new Response("<html>", { status: 200 }), () => new Response("", { status: 503 }), () => { throw new TypeError("refused"); }]) {
    const { code, value, error, asked } = await info(server.url, ["--check", "--json"], url => url.pathname === "/readyz" ? new Response("", { status: 503 }) : at(server, "/api/v1/instance", reply)(url));
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { code: "not_reachable", message: expect.stringMatching(/did not answer as a Reslope server: .*\nThe server is not ready/) } });
    expect(asked).toHaveLength(3);
  }
});
