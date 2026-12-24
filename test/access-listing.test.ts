import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it } from "vitest";
import { GET as inventory } from "@/lib/application/account/inventory";
import { GET as search } from "@/lib/application/find";
import { POST as createToken } from "@/lib/application/identity/tokens";
import { upsertUser } from "@/lib/db-accounts";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { agentVisibility } from "@/lib/mcp/agent-visibility";
import { GET, POST } from "@/lib/mcp/transport";
import { mintSession } from "@/lib/session";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { isolatedSharing } from "./fixtures/sharing";

const origin = "http://test.local";
const query = origin + "/api/v1/search?q=zebrafish";
const library = origin + "/api/v1/me/artifacts";

isolatePostgres();
isolatedSharing({
  RESLOPE_CREATE_POLICY: "open",
  RESLOPE_DEFAULT_VISIBILITY: "private",
  RESLOPE_ALLOWED_EMAIL_DOMAINS: "example.test",
  RESLOPE_OIDC_ISSUER: "https://identity.test",
  RESLOPE_OIDC_CLIENT_ID: "test",
  RESLOPE_OIDC_CLIENT_SECRET: "test",
});

async function signIn(name: string) {
  const account = await upsertUser({
    email: name + "@example.test", emailVerified: true, authProvider: "test", providerSubject: name,
  });
  const session = await mintSession(new Request(origin), account.id);
  return session.cookie.split(";")[0];
}

async function listing(response: Response) {
  expect(response.status).toBe(200);
  return response.json();
}

it("lists each main link for its publisher and only discoverable pages for other readers", async ({ onTestFinished }) => {
  const cookie = await signIn("alice");
  const issued = await createToken(new Request(origin + "/api/v1/me/tokens", {
    method: "POST", headers: { cookie, origin, "content-type": "application/json" },
    body: JSON.stringify({ name: "alice" }),
  }));
  expect(issued.status).toBe(201);
  const headers = { authorization: "Bearer " + (await issued.json()).token };
  const owner = new Client({ name: "access-listing", version: "1" });
  onTestFinished(() => owner.close());
  await owner.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), {
    requestInit: { headers },
    fetch: async (url, options) => {
      const request = new Request(url, options);
      return request.method === "POST" ? POST(request) : GET();
    },
  }));

  async function invoke(name: string, args: Record<string, unknown> = {}) {
    const reply = await owner.callTool({ name, arguments: args });
    expect(Boolean(reply.isError), name).toBe(false);
    const [message] = reply.content as { text: string }[];
    return JSON.parse(message.text);
  }

  const pages = [];
  for (const access of ["private", "team", "unlisted", "public"]) {
    const title = "Zebrafish " + access;
    const page = await invoke("reslope_publish", {
      html: "<html><body><h1>" + title + "</h1></body></html>", title, visibility: access,
    });
    expect(page).toMatchObject({ slug: expect.any(String), access, visibility: access });
    pages.push({ slug: page.slug as string, access });
  }

  const { owned } = await invoke("reslope_find");
  const { results } = await invoke("reslope_find", { query: "zebrafish" });
  const browser = await listing(await inventory(new Request(library, { headers })));
  const matches = await listing(await search(new Request(query, { headers })));
  for (const { slug, access } of pages) {
    const page = (rows: { slug: string }[]) => rows.find(row => row.slug === slug);
    const level = { access, visibility: access };
    expect(await invoke("reslope_get_visibility", { slug })).toMatchObject(level);
    expect(page(owned)).toMatchObject(level);
    if (access === "private" || access === "team") {
      expect(page(results)).toMatchObject(level);
    }
    expect(await invoke("reslope_get_artifact", { slug })).toMatchObject({ access });
    expect(page(browser.owned)).toMatchObject({ access });
    if (access === "private" || access === "team") {
      expect(page(matches.results)).toMatchObject({ access });
    }
  }

  const [personal, team, hidden, everyone] = pages;
  const newestFirst = [everyone, hidden, team, personal];
  expect(owned).toMatchObject(newestFirst);
  // The browser keeps the stored visibility alongside the main link's audience.
  expect(browser.owned).toMatchObject([everyone, hidden, { ...team, visibility: "private" }, personal]);

  await flushAfterResponseForTests();
  const indexed = await listing(await search(new Request(query, { headers })));
  expect(indexed.results).toMatchObject(newestFirst);
  const visitor = await listing(await search(new Request(query)));
  expect(visitor.results).toMatchObject([everyone]);
  const colleague = { cookie: await signIn("bob") };
  const member = await listing(await search(new Request(query, { headers: colleague })));
  expect(member.results).toMatchObject([everyone, team]);
  const otherLibrary = await listing(await inventory(new Request(library, { headers: colleague })));
  expect(otherLibrary.owned).toEqual([]);
});

it("projects known access levels through nested lists and leaves unfamiliar data alone", () => {
  const stored = { visibility: "private" };
  const item = (access: string) => ({ ...stored, access });
  const input = { ...item("team"), nested: [item("signed_in"), stored] };
  expect(agentVisibility(input)).toEqual({
    access: "team", visibility: "team", nested: [{ access: "signed_in", visibility: "signed_in" }, { visibility: "private" }],
  });
  expect(agentVisibility(item("weird"))).toEqual({ visibility: "private", access: "weird" });
  expect(agentVisibility("text")).toBe("text");
});
