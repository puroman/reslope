import { afterEach, expect, it, vi } from "vitest";
import { revokePublishToken } from "@/lib/db-accounts";
import { OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { bearer, home, member } from "./fixtures/agent-account";
import { appToken } from "./fixtures/openapi-call";
import { app as routes, fill, library, send, table, token, type Headers } from "./fixtures/scoped-tokens";

afterEach(() => { vi.unstubAllEnvs(); });

/** These do not look at the token: signing in again, and an upload by its ticket. */
const open = /^(GET \/api\/v1\/instance|POST \/api\/v1\/device\/(start|poll)|PUT \/api\/v1\/uploads\/:versionId\/handoff)$/;

it("says that a token does not work, instead of that something is forbidden or missing", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  const owner = await member(), items = await library(owner.headers), withdrawn = await token(owner);
  await revokePublishToken(withdrawn.id, owner.id);
  const dead: Record<string, Headers> = {
    token_revoked: withdrawn.headers, token_unknown: bearer("ahp_other-server"), "token_unknown (app)": bearer(OAUTH_ACCESS_TOKEN_PREFIX + "other-server"),
  };
  const routes = table.filter(({ method, path }) => path.startsWith("/api/v1/") && !open.test(`${method} ${path}`)), wrong = new Set<string>();
  expect(routes.length).toBeGreaterThan(150);
  for (const [code, headers] of Object.entries(dead)) for (const { method, path } of routes) {
    const { status, text } = await send(method, fill(path, items, owner.id), headers, method === "GET" ? undefined : {});
    if (status === 403 || status === 404 || status === 401 && !text.includes(code.split(" ")[0])) wrong.add(`${method} ${path} ${code}: ${status} ${text.slice(0, 80)}`);
  }
  expect([...wrong]).toEqual([]);
}, 60_000);

it("changes nothing for requests that need no token, or have none", async () => {
  const owner = await member(), { slug } = await library(owner.headers), address = `/api/v1/artifacts/${slug}`, dead = bearer("ahp_other-server");
  expect((await send("GET", address)).status).toBe(404);
  expect((await send("GET", address, (await token(await member())).headers)).status).toBe(404);
  expect((await send("PUT", address + "/sharing", owner.headers, { visibility: "public" })).status).toBe(200);
  expect((await send("GET", address, dead)).status).toBe(200);
  expect((await send("PUT", address + "/tags", {}, { tags: ["tide"] })).status).toBe(403);
  expect((await send("PUT", address + "/tags", dead, { tags: ["tide"] })).status).toBe(401);
});

it("says that a good token belongs to an account that the server does not admit", async () => {
  const owner = await member(), { slug } = await library(owner.headers), personal = await token(owner), app = await appToken(owner, "artifacts:read artifacts:write");
  await send("PUT", `/api/v1/artifacts/${slug}/sharing`, owner.headers, { visibility: "public" });
  const ask = async (headers: Headers) => {
    const { status, json } = await send("GET", "/api/v1/auth/me", headers);
    return [status, json.code];
  };
  expect(await ask(personal.headers)).toEqual([200, undefined]);
  vi.stubEnv("RESLOPE_SIGN_IN_POLICY", "restricted");
  vi.stubEnv("RESLOPE_SIGN_IN_EMAILS", "ann@example.org");
  for (const { headers } of [personal, app]) {
    expect(await ask(headers)).toEqual([401, "token_not_admitted"]);
    expect((await send("PUT", `/api/v1/artifacts/${slug}/tags`, headers, { tags: ["tide"] })).text).toMatch(/does not admit its account.*Ask an administrator/);
    expect((await send("GET", `/api/v1/artifacts/${slug}`, headers)).status).toBe(200);
  }
  // Whoever does not hold a good token learns nothing about the account.
  expect(await ask(bearer("ahp_other-server"))).toEqual([401, "token_unknown"]);
  await revokePublishToken(personal.id, owner.id);
  expect(await ask(personal.headers)).toEqual([401, "token_revoked"]);
  vi.stubEnv("RESLOPE_SIGN_IN_EMAILS", owner.email);
  expect(await ask(app.headers)).toEqual([200, undefined]);
});

it("tells an agent the same reason, and asks it to connect again as for every refused token", async () => {
  const owner = await member(), good = await token(owner), withdrawn = await token(owner);
  await revokePublishToken(withdrawn.id, owner.id);
  const app = await appToken(owner, "artifacts:read", home + "/mcp");
  const ask = async (headers: Headers) => {
    const reply = await routes.request(home + "/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" } });
    return { status: reply.status, challenge: reply.headers.get("www-authenticate"), body: await reply.text() };
  };
  for (const { headers } of [good, app]) expect(await ask(headers)).toMatchObject({ status: 200 });
  vi.stubEnv("RESLOPE_SIGN_IN_POLICY", "restricted");
  vi.stubEnv("RESLOPE_SIGN_IN_EMAILS", "ann@example.org");
  const cases = [[good, /"token_not_admitted"/], [app, /"token_not_admitted"/], [withdrawn, /"invalid_token"/], [{ headers: bearer("ahp_other-server") }, /"invalid_token"/]] as const;
  for (const [{ headers }, code] of cases) expect(await ask(headers)).toMatchObject({ status: 401, challenge: expect.stringContaining('error="invalid_token"'), body: expect.stringMatching(code) });
  expect((await ask(good.headers)).body).toMatch(/does not admit its account.*Ask an administrator/);
});
