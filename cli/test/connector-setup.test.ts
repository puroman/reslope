import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient, type ConnectorKey } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

const KEY = "provider-read-key-abcd", ANN = "ann@example.com";
const http: ConnectorKey = { name: "metrics", host: "api.example.com", state: "needs_key", addedAt: null,
  declaration: { type: "http", host: "api.example.com", every: "1h", requests: { daily: { get: "/v1/daily", keep: ["rows"], into: "live/daily" } } } };
const docs: ConnectorKey = { name: "notes", host: "docs.googleapis.com", state: "needs_key", addedAt: null,
  declaration: { type: "google_docs", every: "1h", requests: { notes: { documentId: "1Example", into: "live/notes" } } } };
const linear: ConnectorKey = { name: "orb", host: "api.linear.app", state: "needs_key", addedAt: null,
  declaration: { type: "linear", every: "1h", requests: { orb: { project: "Orb", into: "live/orb" } } } };

/** An artifact of Ann with these connectors, and the command line with a token that has these powers. */
async function setUp(server: FakeServer, scopes = ["connectors"]) {
  const { state } = server, { slug } = await new ReslopeClient({ baseUrl: server.url, token: state.token(ANN) }).createPaste("<p>Tide</p>");
  state.connectors.set(slug, structuredClone([http, docs, linear]));
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", state.empowered(scopes, ANN));
  state.requests = [];
  const asked: string[] = [];
  const cli = async (args: string[], { stdin = "", answer }: { stdin?: string; answer?: string } = {}) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(["connectors", ...args], { out: line => out.push(line), err: line => err.push(line), stdin: async () => stdin,
      ...answer !== undefined && { ask: async (question: string) => { asked.push(question); return answer; } } });
    const text = out.join("\n"), json = args.includes("--json");
    expect(text + err.join("\n") + asked.join("\n")).not.toContain(KEY);
    return { code, out: text, value: json && !code ? JSON.parse(text) : undefined, error: json && code ? JSON.parse(err.at(-1)!).error : undefined };
  };
  const row = (name: string) => state.connectors.get(slug)!.find(item => item.name === name)!;
  const changes = () => state.requests.filter(({ method }) => method !== "GET");
  return { slug, cli, asked, row, changes };
}

it("set-key shows the declaration, asks, and sends the key from a file or the input", async ({ dir, server }) => {
  const { slug, cli, asked, row, changes } = await setUp(server), file = join(dir, "key.txt");
  writeFileSync(file, KEY + "\n");
  const args = ["set-key", slug, "metrics", "--key-file"];
  expect((await cli([...args, file, "--json"])).code).toBe(2);
  expect((await cli([...args, "-"], { stdin: KEY, answer: "yes" })).code).toBe(2);
  expect(await cli([...args, join(dir, "absent"), "--yes", "--json"])).toMatchObject({ code: 1, error: { message: expect.not.stringContaining("may have been saved") } });
  expect((await cli([...args, file, "--dry-run", "--json"])).value).toMatchObject({ slug, connector: { name: "metrics" }, dryRun: true });
  expect((await cli([...args, file], { answer: "no" })).code).toBe(1);
  expect(changes()).toEqual([]);
  expect(asked[0]).toMatch(/^Store the key of metrics for api\.example\.com[^]*GET https:\/\/api\.example\.com\/v1\/daily[^]*Whoever may read that data/);
  expect((await cli([...args, file], { answer: "yes" })).code).toBe(0);
  expect((await cli([...args, "-", "--yes"], { stdin: KEY })).code).toBe(0);
  expect(server.state.connectorKeys).toEqual([KEY, KEY]);
  expect(row("metrics").state).toBe("live");
  expect(await cli(["set-key", slug, "notes", "--key-file", file, "--yes", "--json"])).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("connectors connect") } });
});

it("approve confirms the host and the declaration that was shown", async ({ server }) => {
  const { slug, cli, row } = await setUp(server);
  row("metrics").state = "needs_approval";
  expect((await cli(["approve", slug, "metrics", "--yes", "--json"])).value).toMatchObject({ changed: true, connector: { host: "api.example.com" }, next: expect.stringContaining("connectors status") });
  expect(row("metrics").state).toBe("live");
  expect(await cli(["approve", slug, "other", "--yes", "--json"])).toMatchObject({ code: 1, error: { code: "not_found" } });
});

it("connect gives the provider's link, and sends a connector with a key to set-key", async ({ server }) => {
  const { slug, cli } = await setUp(server);
  for (const [name, provider] of [["notes", "google"], ["orb", "linear"]]) {
    expect((await cli(["connect", slug, name, "--json"])).value).toMatchObject({ provider, authorizationUrl: `https://${provider}.example/consent?state=one` });
  }
  expect((await cli(["connect", slug, "notes"])).out).toContain("https://google.example/consent?state=one");
  expect(await cli(["connect", slug, "metrics", "--json"])).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("connectors set-key") } });
});

it("sends nothing without the power connectors", async ({ server }) => {
  const { slug, cli, changes } = await setUp(server, ["sign-ins"]);
  for (const args of [["approve", slug, "metrics", "--yes"], ["connect", slug, "notes"]]) {
    expect(await cli([...args, "--json"])).toMatchObject({ code: 3, error: { code: "insufficient_scope" } });
  }
  expect(changes()).toEqual([]);
});
