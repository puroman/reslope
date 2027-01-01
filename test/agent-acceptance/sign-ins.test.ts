import { createHash, randomBytes } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { register, token as exchange } from "@/lib/application/identity/exchange";
import { deviceApprove } from "@/lib/application/identity/linked-accounts";
import { member, open, origin } from "../remote-mcp/session";

beforeEach(() => vi.stubEnv("RESLOPE_PUBLIC_URL", origin));

/** A person gives an agent the power to manage their sign-ins once, in the browser. Everything after that is MCP. */
async function trusted() {
  const person = await member("owner");
  const asked = await person.ok("sign_in_start", { name: "Assistant", scopes: ["sign-ins"] });
  expect(await person.ok("sign_in_poll", { device_code: asked.device_code })).toEqual({ status: "pending" });
  const click = new Request(origin + "/api/v1/device/approve", { method: "POST", headers: person.headers, body: JSON.stringify({ user_code: asked.user_code, scopes: ["sign-ins"] }) });
  expect((await deviceApprove(click)).status).toBe(200);
  const given = await person.ok("sign_in_poll", { device_code: asked.device_code });
  expect(given).toMatchObject({ status: "approved", scopes: ["sign-ins"] });
  return { person, agent: await open(given.token), until: given.expiresAt as number };
}

it("connects another program through MCP, and that program publishes as the person", async () => {
  const { person, agent, until } = await trusted();
  const { user_code, device_code } = await agent.ok("sign_in_start", { name: "Nightly report" });
  await person.refused("sign_in_approve", { user_code, scopes: [] });
  expect(await agent.ok("sign_in_approve", { user_code })).toEqual({ approved: false, review: { name: "Nightly report", scopes: [], expiresAt: until } });
  expect(await agent.ok("sign_in_poll", { device_code })).toEqual({ status: "pending" });
  expect(await agent.ok("sign_in_approve", { user_code, scopes: [] })).toEqual({ approved: true });
  const { token, expiresAt } = await agent.ok("sign_in_poll", { device_code });
  expect(expiresAt).toBe(until);
  await agent.refused("sign_in_poll", { device_code });
  const program = await open(token);
  const { slug } = await program.ok("publish", { title: "Tide table", html: "<h1>High water</h1>", share: false });
  expect((await person.ok("find")).owned).toContainEqual(expect.objectContaining({ slug }));
  // It was not given the power to let others in.
  await program.refused("sign_in_approve", { user_code: (await program.ok("sign_in_start")).user_code, scopes: [] });
});

it("never hands on a power through MCP that the agent does not have", async () => {
  const { agent } = await trusted();
  const { user_code, device_code } = await agent.ok("sign_in_start", { scopes: ["admin"] });
  expect((await agent.refused("sign_in_approve", { user_code, scopes: ["admin"] })).error).toContain("only hand on powers that it has");
  expect(await agent.ok("sign_in_poll", { device_code })).toEqual({ status: "pending" });
});

it("reviews an app, declines it, allows it, and the app works until the agent's own end", async () => {
  const { person, agent, until } = await trusted(), redirect_uri = "http://127.0.0.1:4510/complete";
  const registered = await register.POST(new Request(origin + "/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Field notes", redirect_uris: [redirect_uri] }) }));
  const { client_id } = await registered.json(), code_verifier = randomBytes(32).toString("base64url");
  const url = origin + "/oauth/authorize?" + new URLSearchParams({ response_type: "code", client_id, redirect_uri, state: "s1", scope: "artifacts:read",
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url"), code_challenge_method: "S256" });
  expect(await person.ok("app_review", { url })).toMatchObject({ kind: "invalid", title: "Browser sign-in required" });
  await agent.refused("app_review", { url: url.replace(origin, "https://elsewhere.example") });
  const review = () => agent.ok("app_review", { url });
  const first = await review();
  expect(first).toMatchObject({ kind: "consent", clientName: "Field notes", returnHost: "127.0.0.1:4510", returnKind: "loopback", scopes: ["artifacts:read"] });
  await person.refused("app_decide", { request_id: first.requestId, decision: "allow" });
  const answer = async (request_id: string, decision: string) => new URL((await agent.ok("app_decide", { request_id, decision })).location).searchParams;
  expect((await answer(first.requestId, "decline")).get("error")).toBe("access_denied");
  await agent.refused("app_decide", { request_id: first.requestId, decision: "allow" });
  const allowed = await answer((await review()).requestId, "allow");
  expect(allowed.get("state")).toBe("s1");
  const redeem = (fields: Record<string, string>) => exchange.POST(new Request(origin + "/oauth/token", { method: "POST", body: new URLSearchParams({ client_id, ...fields }) }));
  const granted = await (await redeem({ grant_type: "authorization_code", code: allowed.get("code")!, code_verifier, redirect_uri })).json();
  const app = await open(granted.access_token);
  expect((await app.ok("connection")).user.email).toBe("owner@example.test");
  // The connection would otherwise last 90 days.
  vi.spyOn(Date, "now").mockReturnValue(until + 1);
  expect(await (await redeem({ grant_type: "refresh_token", refresh_token: granted.refresh_token })).json()).toMatchObject({ error: "invalid_grant" });
});
