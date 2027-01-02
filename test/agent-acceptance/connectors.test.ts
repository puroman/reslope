import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deviceApprove, devicePoll, deviceStart } from "@/lib/application/identity/linked-accounts";
import { finishGoogle } from "@/lib/application/site-connectors";
import { revokePublishToken } from "@/lib/db-accounts";
import { googleDocsCallbackPath } from "@/lib/google-docs-oauth";
import { hashTokenSecret } from "@/lib/publish-token";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { account, member, open, origin } from "../remote-mcp/session";

const key = "provider-read-key-abcd", refresh = "offline-google-fixture-token";
const sent: { url: string; authorization: string | null }[] = [];
const metrics = (every: string) => ({ type: "http", host: "metrics.example.com", every, requests: { daily: { get: "/v1/daily", keep: ["count"], into: "live/daily" } } });
const capabilities = (every = "1h") => ({ db: {}, connectors: {
  metrics: metrics(every),
  notes: { type: "google_docs", every: "1h", requests: { notes: { documentId: "1Example", into: "live/notes" } } },
  orb: { type: "linear", every: "1h", requests: { orb: { project: "Orb", fields: ["identifier", "title"], into: "live/orb" } } },
} });

beforeEach(() => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_SECRET_KEYS", "fixture:" + "68".repeat(32));
  for (const provider of ["GOOGLE_DOCS", "LINEAR"]) {
    vi.stubEnv(`RESLOPE_${provider}_CLIENT_ID`, "fixture-client");
    vi.stubEnv(`RESLOPE_${provider}_CLIENT_SECRET`, "fixture-secret");
  }
  sent.length = 0;
  __setSafeFetchTransportForTests({
    lookup: async () => [{ address: "8.8.8.8" }],
    fetch: async (url, init) => {
      sent.push({ url, authorization: new Headers(init.headers).get("authorization") });
      return url === "https://oauth2.googleapis.com/token"
        ? Response.json({ access_token: "access-google-fixture-token", refresh_token: refresh, token_type: "Bearer", scope: "https://www.googleapis.com/auth/documents.readonly" })
        : Response.json({ count: 21, ignored: true });
    },
  });
});
afterEach(() => __setSafeFetchTransportForTests(null));

/** A token with these powers, asked for by an agent and approved by the person in their browser. */
async function empowered(headers: Record<string, string>, scopes: string[]) {
  const post = (handle: (request: Request) => Promise<Response>, path: string, body: object, extra = {}) =>
    handle(new Request(origin + "/api/v1/device/" + path, { method: "POST", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify(body) })).then(reply => reply.json());
  const { user_code, device_code } = await post(deviceStart, "start", { name: "agent", scopes });
  expect(await post(deviceApprove, "approve", { user_code, scopes }, headers)).toEqual({ ok: true });
  const { token } = await post(devicePoll, "poll", { device_code });
  return { token: token as string, ...await open(token) };
}
async function publish() {
  const owner = await member("author"), agent = await empowered(owner.headers, ["connectors", "sign-ins"]);
  const { slug, versionId } = await owner.ok("publish", { title: "Estuary numbers", html: "<h1>Numbers</h1>", visibility: "private", capabilities: capabilities() });
  const review = async () => {
    const { declarationHash: declaration_hash, connectors } = await agent.ok("connector_status", { slug, declarations: true });
    return { declaration_hash, connectors: connectors as { name: string; host: string; declaration: unknown }[] };
  };
  const state = async (name: string) => (await agent.ok("connector_status", { slug })).connectors.find((row: { name: string }) => row.name === name).state;
  return { owner, agent, slug: slug as string, versionId: versionId as string, review, state };
}

it("stores a key after a review, runs with it, and stops when it is disconnected", async () => {
  const { owner, agent, slug, review, state } = await publish(), { declaration_hash, connectors } = await review();
  const target = { slug, name: "metrics" }, { host, declaration } = connectors.find(row => row.name === "metrics")!;
  expect(declaration).toMatchObject({ requests: { daily: { get: "/v1/daily" } } });
  expect((await agent.refused("connector_set_key", { ...target, declaration_hash, key })).code).toBe("confirm_host");
  expect((await agent.refused("connector_set_key", { ...target, declaration_hash: "0".repeat(64), confirmed_host: host, key })).code).toBe("declaration_conflict");
  expect(await state("metrics")).toBe("needs_key");

  const stored = await agent.ok("connector_set_key", { ...target, declaration_hash, confirmed_host: host, key });
  expect(stored).toEqual({ ok: true });
  expect(await state("metrics")).toBe("live");
  expect(JSON.stringify(await review())).not.toContain(key);
  expect(await agent.ok("connector_run", target)).toMatchObject({ code: "ok" });
  expect(sent).toEqual([{ url: "https://metrics.example.com/v1/daily", authorization: "Bearer " + key }]);
  expect(JSON.stringify(await owner.ok("data_read", { slug, action: "get", path: "live/daily" }))).toContain('"count":21');

  expect(await agent.ok("connector_disconnect", target)).toEqual({ ok: true });
  expect(await state("metrics")).toBe("needs_key");
  await agent.refused("connector_run", target);
  expect(sent).toHaveLength(1);
});

it("stops a changed connector until its owner's agent approves the new declaration", async () => {
  const { owner, agent, slug, versionId, review, state } = await publish(), target = { slug, name: "metrics", confirmed_host: "metrics.example.com" };
  const { declaration_hash: before } = await review();
  await agent.ok("connector_set_key", { ...target, declaration_hash: before, key });
  await owner.ok("update", { slug, expected_version: versionId, capabilities: capabilities("2h") });
  expect(await state("metrics")).toBe("needs_approval");
  expect((await agent.refused("connector_approve", { ...target, declaration_hash: before })).code).toBe("declaration_conflict");
  expect(await agent.ok("connector_approve", { ...target, declaration_hash: (await review()).declaration_hash })).toEqual({ ok: true });
  expect(await state("metrics")).toBe("live");
});

it("starts Google Docs and Linear connections that only the same person's browser can finish", async () => {
  const { owner, agent, slug, review, state } = await publish(), { declaration_hash } = await review();
  const start = async (name: string, provider: string) => new URL((await agent.ok("connector_connect", { slug, name, provider, declaration_hash })).authorizationUrl);
  const back = (auth: URL, cookie?: string, token?: string) => finishGoogle(new Request(`${origin}${googleDocsCallbackPath}?state=${auth.searchParams.get("state")}&code=fixture-code`, { headers: { ...cookie && { cookie }, ...token && { authorization: "Bearer " + token } } }));
  expect((await start("orb", "linear")).origin).toBe("https://linear.app");
  await agent.refused("connector_connect", { slug, name: "orb", provider: "google", declaration_hash });

  const auth = await start("notes", "google");
  expect(auth.origin).toBe("https://accounts.google.com");
  expect((await back(auth, (await account("stranger")).headers.cookie)).status).toBe(400);
  const signIn = await back(auth), location = new URL(signIn.headers.get("location")!);
  expect([signIn.status, location.origin + location.pathname]).toEqual([303, origin + "/api/auth/login"]);
  expect(location.searchParams.get("return_to")).toBe(`${googleDocsCallbackPath}?state=${auth.searchParams.get("state")}&code=fixture-code`);
  expect((await back(auth, owner.headers.cookie, agent.token)).headers.get("location")).toBe(location.href);
  expect([await state("notes"), sent]).toEqual(["needs_key", []]);

  const finished = await back(auth, owner.headers.cookie);
  expect(finished.headers.get("location")).toBe(`${origin}/s/${slug}?panel=live&google_docs=connected`);
  expect(await state("notes")).toBe("live");
  expect((await back(auth, owner.headers.cookie)).status).toBe(400);

  const late = await start("notes", "google");
  await revokePublishToken(hashTokenSecret(agent.token), owner.userId);
  expect((await back(late, owner.headers.cookie)).status).toBe(400);
});

it("refuses a token without the power, and everybody but the owner", async () => {
  const { owner, slug, review, state } = await publish(), { declaration_hash } = await review();
  const target = { slug, name: "metrics", declaration_hash, confirmed_host: "metrics.example.com" };
  await owner.ok("set_visibility", { slug, visibility: "public" });
  const other = await empowered((await account("reader")).headers, ["connectors", "sign-ins"]);
  for (const [peer, code] of [[owner, "insufficient_scope"], [other, "role_required"]] as const) {
    expect((await peer.refused("connector_set_key", { ...target, key })).code).toBe(code);
    expect((await peer.refused("connector_approve", target)).code).toBe(code);
    expect((await peer.refused("connector_connect", { slug, name: "notes", provider: "google", declaration_hash })).code).toBe(code);
    expect((await peer.refused("connector_disconnect", { slug, name: "metrics" })).code).toBe(code);
  }
  expect(await state("metrics")).toBe("needs_key");
});
