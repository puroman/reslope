/** `--tenant` and RESLOPE_TENANT take the slug or the ID of a workspace. Only the ID is sent, stored and suggested. */
import { join } from "node:path";
import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const LIST = "GET /api/v1/tenants";
/** About no single workspace, or with its ID in the call. They go out without the one of the call. */
const FREE = /^\w+ \/api\/v1\/(tenants$|auth\/me$|me\/sharing\/)/;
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
  const page = put(dir, "report.html", "<html><body>Coast</body></html>"), sent: [string, string | null][] = [], reasons: string[] = [];
  const send = (async (input: string, init: RequestInit) => {
    const { pathname } = new URL(input), call = init.method + " " + pathname;
    const headers = new Headers(init.headers);
    sent.push([call, headers.get("x-artifact-tenant")]);
    if (FREE.test(call)) expect(headers.get("x-artifact-tenant"), call).toBeNull();
    if (headers.has("x-management-reason")) reasons.push(call);
    return refuse?.test(call) ? Response.json({ error: "later" }, { status: 503 }) : fetch(input, init);
  }) as typeof fetch;
  const cli = async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    sent.length = 0;
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
    return { code, out: out.join("\n"), err: err.join("\n"), lists: sent.filter(([call]) => call === LIST).length, tenants: [...new Set(sent.filter(([call]) => !FREE.test(call)).map(([, tenant]) => tenant))] };
  };
  return { cli, page, sent, reasons };
}

it("sends the ID of a workspace that is named by its slug, after one look at the list", async ({ server, dir }) => {
  const { cli, page, sent } = setup(server, dir);
  // With tags, the command uses more than one request before and after the content.
  const publish = ["publish", page, "--title", "Coast", "--tag", "type:report", "--json"];
  expect(await cli("--tenant", "design", ...publish)).toMatchObject({ code: 0, lists: 1, tenants: ["tenant_1"] });
  // Nothing of the workspace goes out before the list.
  expect(sent.findIndex(([call]) => call === LIST)).toBeLessThan(sent.findIndex(([call]) => !FREE.test(call)));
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

it("sends no change for an unknown word or a workspace the person is not in, and names the list", async ({ server, dir }) => {
  const { cli, page } = setup(server, dir), list = `reslope --base=${server.url} workspace list`;
  for (const word of ["nowhere", "sales", "Design"]) for (const command of [["publish", page, "--tag", "type:report"], ["push", join(dir)], ["find"], ["admin", "status"]]) {
    const message = `You see no workspace with the ID or slug ${word}. The ones you see: ${list}`;
    const { code, err, lists, tenants } = await cli("--tenant", word, ...command, "--json");
    expect({ code, lists, tenants, error: JSON.parse(err).error }, command[0]).toEqual({ code: 1, lists: 1, tenants: [], error: { code: "not_found", message, next: list } });
    expect(await cli("--tenant", word, ...command)).toMatchObject({ code: 1, err: expect.stringContaining(message), tenants: [] });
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

it("looks up with the client of the call, so the reason of an administrator never reaches the list", async ({ server, dir }) => {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).createPaste("<p>Coast</p>");
  const { cli, sent, reasons } = setup(server, dir, { token: server.state.operatorToken }), access = ["admin", "artifacts", "access"], reason = ["--reason", "Check sharing"];
  server.state.sites.get(slug)!.admin = { tenantId: "tenant_1" };
  for (const [word, id] of [["design", "tenant_1"], ["studio", "studio"], ["tenant_1", "tenant_1"]]) for (const args of [["show", slug], ["set", slug, "--audience", "login", "--dry-run"]]) {
    reasons.length = 0;
    const { code, err, lists, tenants } = await cli("--tenant", word, ...access, ...args, ...reason);
    expect({ code, lists, tenants: tenants.filter(tenant => tenant !== null) }, err).toEqual({ code: 0, lists: word === id ? word === "studio" ? 1 : 0 : 1, tenants: [id] });
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons).not.toContain(LIST);
  }
  // The server saw no reason, so nobody is told that it may have recorded one.
  const { code, err } = await cli("--tenant", "nowhere", ...access, "set", slug, "--audience", "login", "--yes", ...reason);
  expect({ code, err }).toEqual({ code: 1, err: expect.stringMatching(/^You see no workspace with the ID or slug nowhere\.[^\n]*$/) });
  expect(sent.filter(([call]) => !call.startsWith("GET "))).toEqual([]);
});

it("suggests a command that works also when it was built before the first request, with the word as typed", async ({ server, dir }) => {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).createPaste("<p>Coast</p>"), next = `reslope --base=${server.url} --tenant=design `;
  const { cli } = setup(server, dir, { refuse: /data\/write$|\/pins\b/ }), update = ["data", "update", slug, "notes/one", '{"title":"New"}', "--if-version", "1", "--operation-key", "edit1"];
  const { err } = await cli("--tenant", "design", ...update);
  expect(err).toContain(`Look before you repeat it: ${next}data get ${slug} notes/one`);
  expect(JSON.parse((await cli("--tenant", "design", ...update, "--json")).err).error.next).toBe(`${next}data get ${slug} notes/one`);
});

it("never says that a change may have been saved when only the lookup failed", async ({ server, dir }) => {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).createPaste("<p>Coast</p>"), { cli, sent } = setup(server, dir, { refuse: /tenants$/ });
  for (const args of [["data", "update", slug, "notes/one", '{"title":"New"}', "--if-version", "1"], ["pins", "add", slug], ["delete", slug], ["uploads", "cancel", "up_1", "--yes"]]) {
    expect(await cli("--tenant", "design", ...args), args[0]).toMatchObject({ code: 1, err: expect.stringMatching(/^No change was sent, because the workspace design could not be looked up: [^\n]*later[^\n]*$/), tenants: [] });
    expect(sent.filter(([call]) => !call.startsWith("GET "))).toEqual([]);
  }
});

it("a wrong RESLOPE_TENANT leaves what is about no workspace, or names its own", async ({ server, dir }) => {
  const { cli, page } = setup(server, dir), { state } = server;
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("ann@example.com") }).createPaste("<p>Coast</p>");
  state.memberOf = [{ id: "tenant_1", name: "Design" }];
  state.home = { ...state.memberOf[0], disabledAt: null };
  const { value } = await (async () => { const { out } = await cli("publish", page, "--anonymous", "--json"); return { value: JSON.parse(out) }; })();
  vi.stubEnv("RESLOPE_TENANT", "nowhere");
  for (const args of [["whoami"], ["defaults", "show"], ["defaults", "show", "--workspace", "design"], ["defaults", "set", "--audience", "private", "--workspace", "tenant_1"], ["access", "show", slug], ["claim"], ["claim", value.slug, "--workspace", "design", "--dry-run"]]) {
    const { code, err, tenants } = await cli(...args);
    expect({ code, tenants: tenants.filter(tenant => tenant !== null) }, args.join(" ") + err).toEqual({ code: 0, tenants: [] });
  }
  expect(await cli("claim", value.slug, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("ID or slug nowhere.") });
  expect(state.adopted).toEqual([]);
  expect(await cli("claim", value.slug, "--workspace", "design", "--yes")).toMatchObject({ code: 0 });
  expect(state.adopted.map(({ tenantId }) => tenantId)).toEqual(["tenant_1"]);
});
