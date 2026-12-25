/** `--tenant` and RESLOPE_TENANT take the slug or the ID of a workspace. Only the ID is sent, stored and suggested. */
import { join } from "node:path";
import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const LIST = "GET /api/v1/tenants";
/** Ann is in Design, whose slug is not its ID, and in an older one whose ID is the slug of another. Nobody is in Sales. */
function setup(server: FakeServer, dir: string, { token = server.token("ann@example.com") as string | undefined, refuse }: { token?: string; refuse?: RegExp } = {}) {
  const { state } = server, ann = state.account("ann@example.com");
  if (!state.workspaces.some(row => row.id === "tenant_1")) {
    state.workspaces.push({ id: "tenant_1", slug: "design", name: "Design", disabledAt: null }, { id: "tenant_2", slug: "sales", name: "Sales", disabledAt: null },
      { id: "studio", slug: "studio-old", name: "Older", disabledAt: null }, { id: "tenant_3", slug: "studio", name: "Studio", disabledAt: null });
    for (const id of ["tenant_1", "studio", "tenant_3"]) state.join(ann, id);
  }
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", token);
  for (const key of ["RESLOPE_TENANT", "RESLOPE_SHARE_TOKEN"]) vi.stubEnv(key, undefined);
  const page = put(dir, "report.html", "<html><body>Coast</body></html>"), sent: [string, string | null][] = [];
  const send = (async (input: string, init: RequestInit) => {
    const { pathname } = new URL(input), call = init.method + " " + pathname;
    sent.push([call, new Headers(init.headers).get("x-artifact-tenant")]);
    return refuse?.test(call) ? Response.json({ error: "later" }, { status: 503 }) : fetch(input, init);
  }) as typeof fetch;
  const cli = async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    sent.length = 0;
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
    return { code, out: out.join("\n"), err: err.join("\n"), lists: sent.filter(([call]) => call === LIST).length, tenants: [...new Set(sent.filter(([call]) => call !== LIST).map(([, tenant]) => tenant))] };
  };
  return { cli, page, sent };
}

it("sends the ID of a workspace that is named by its slug, after one look at the list", async ({ server, dir }) => {
  const { cli, page, sent } = setup(server, dir);
  // With tags, the command uses more than one request before and after the content.
  const publish = ["publish", page, "--title", "Coast", "--tag", "type:report", "--json"];
  expect(await cli("--tenant", "design", ...publish)).toMatchObject({ code: 0, lists: 1, tenants: ["tenant_1"] });
  expect(sent[0]).toEqual([LIST, null]);
  vi.stubEnv("RESLOPE_TENANT", "design");
  expect(await cli(...publish)).toMatchObject({ code: 0, lists: 1, tenants: ["tenant_1"] });
  // The option goes first.
  expect(await cli("--tenant", "studio-old", ...publish)).toMatchObject({ code: 0, lists: 1, tenants: ["studio"] });
});

it("sends an ID as it is, without an extra request", async ({ server, dir }) => {
  const { cli, page } = setup(server, dir);
  for (const id of ["tenant_1", "tenant_2", "init"]) expect(await cli("--tenant", id, "publish", page, "--json")).toMatchObject({ code: 0, lists: 0, tenants: [id] });
  // An older ID can look like a slug. It stays valid, also when it is the slug of another workspace.
  expect(await cli("--tenant", "studio", "publish", page, "--json")).toMatchObject({ code: 0, lists: 1, tenants: ["studio"] });
});

it("sends nothing for an unknown word or a workspace the person is not in, and names the list", async ({ server, dir }) => {
  const { cli, page } = setup(server, dir), list = `reslope --base=${server.url} workspace list`;
  for (const word of ["nowhere", "sales", "Design"]) for (const command of [["publish", page, "--tag", "type:report"], ["push", join(dir)], ["find"], ["admin", "status"]]) {
    const message = `You see no workspace with the ID or slug ${word}. The ones you see: ${list}`;
    const { code, err, lists, tenants } = await cli("--tenant", word, ...command, "--json");
    expect({ code, lists, tenants, error: JSON.parse(err).error }, command[0]).toEqual({ code: 1, lists: 1, tenants: [], error: { code: "not_found", message, next: list } });
    expect(await cli("--tenant", word, ...command)).toMatchObject({ code: 1, err: message, tenants: [] });
  }
  expect(server.state.sites.size).toBe(0);
  // The command that it names works, also while the variable still has the word.
  vi.stubEnv("RESLOPE_TENANT", "nowhere");
  expect(await cli("workspace", "list")).toMatchObject({ code: 0, out: expect.stringContaining("tenant_1\tdesign\tDesign") });
});

it("does not go on when the list cannot be read", async ({ server, dir }) => {
  const { cli, page } = setup(server, dir, { refuse: /tenants$/ });
  expect(await cli("--tenant", "design", "publish", page)).toMatchObject({ code: 1, tenants: [] });
  expect(server.state.sites.size).toBe(0);
});

it("keeps the ID in what it suggests and in what it stores for a repeat", async ({ server, dir }) => {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).createPaste("<p>Coast</p>");
  const { cli } = setup(server, dir, { refuse: /description$/ });
  const { code, err } = await cli("--tenant", "design", "update", slug, "--title", "Wind", "--description", "Weekly");
  expect({ code, err }).toEqual({ code: 5, err: expect.stringContaining(`reslope --base=${server.url} --tenant=tenant_1 set --description=Weekly ${slug}`) });
  const identity = (context: Parameters<ReslopeClient["setContext"]>[0]) => new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).setContext(context).recoveryIdentity();
  expect(await identity({ tenantId: "design", findTenant: async () => "tenant_1" })).toBe(await identity({ tenantId: "tenant_1" }));
});

it("looks nothing up without a sign-in, with --anonymous, through a link, or with a token that has ended", async ({ server, dir }) => {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).createPaste("<p>Coast</p>");
  server.state.sites.get(slug)!.visibility = "public";
  const { cli, page } = setup(server, dir), read = ["--tenant", "nowhere", "read", slug];
  expect(await cli("--share-token", "secret", ...read)).toMatchObject({ lists: 0, tenants: ["nowhere"] });
  expect(await cli("--tenant", "nowhere", "read", `${server.url}/s/${slug}`)).toMatchObject({ code: 0, lists: 0, tenants: ["nowhere"] });
  vi.stubEnv("RESLOPE_TENANT", "nowhere");
  expect(await cli("--anonymous", "publish", page)).toMatchObject({ code: 0, lists: 0, tenants: [null] });
  // The server says itself what a visitor may do.
  vi.stubEnv("RESLOPE_TOKEN", "ended");
  expect(await cli(...read)).toMatchObject({ code: 0, lists: 1, tenants: ["nowhere"], err: expect.stringContaining("does not accept the token") });
  vi.stubEnv("RESLOPE_TOKEN", undefined);
  expect(await cli(...read)).toMatchObject({ code: 0, lists: 0, tenants: ["nowhere"] });
});
