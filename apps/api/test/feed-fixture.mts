import assert from "node:assert/strict";
import { createHash, randomBytes, type BinaryToTextEncoding } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { Pool } from "pg";

export const feedAccounts = {
  owner: { subject: "transport-feed-owner", email: "owner@team.example.test", displayName: "Fixture Owner" },
  collaborator: { subject: "transport-feed-collaborator", email: "collaborator@team.example.test", displayName: "Fixture Collaborator" },
  team: { subject: "transport-feed-team", email: "member@team.example.test", displayName: "Fixture Team Member" },
  guest: { subject: "transport-feed-guest", email: "guest@outside.example.test", displayName: "Fixture Guest" },
};

export type FeedAccount = keyof typeof feedAccounts;
export interface FeedActor { id: string; token: string }
interface SignInFlow { redirectUri: string; state: string; nonce: string; challenge: string }

const hash = (text: string, encoding: BinaryToTextEncoding = "hex") => createHash("sha256").update(text).digest(encoding);
const random = () => randomBytes(24).toString("base64url");

async function formBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

export async function startFeedOidcFixture({ publicUrl, silentAccount }: { publicUrl: string; silentAccount?: FeedAccount }) {
  assert.ok(silentAccount === undefined || Object.hasOwn(feedAccounts, silentAccount), "Choose a valid fixture IdP identity");
  const base = new URL(publicUrl);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Use a loopback fixture deployment");
  const deployment = base.href.replace(/\/$/, "");
  const redirects = [
    `${deployment}/api/auth/callback`,
    `${deployment}/v1/access/auth/oauth/callback`,
  ];
  const clientId = "feed-fixture";
  const clientSecret = random();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...await exportJWK(publicKey), kid: "feed-fixture", alg: "RS256", use: "sig" };
  const pending = new Map<string, SignInFlow>();
  const codes = new Map<string, SignInFlow & { account: FeedAccount }>();
  let exchanges = 0;
  let issuer: string;
  const server = createServer((request, response) => {
    function json(code: number, body: unknown) {
      response.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(body));
    }
    function redirect(url: URL) {
      response.writeHead(302, { location: url.href, "cache-control": "no-store" });
      response.end();
    }
    function authorize(flow: SignInFlow, account: FeedAccount) {
      const code = random();
      codes.set(code, { ...flow, account });
      const callback = new URL(flow.redirectUri);
      callback.searchParams.set("state", flow.state);
      callback.searchParams.set("code", code);
      return redirect(callback);
    }
    async function respond() {
      const url = new URL(request.url!, issuer);
      if (request.method === "GET" && url.pathname === "/.well-known/openid-configuration") {
        return json(200, {
          issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        });
      }
      if (request.method === "GET" && url.pathname === "/jwks") return json(200, { keys: [key] });
      if (request.method === "GET" && url.pathname === "/authorize") {
        const params = url.searchParams;
        const flow = {
          redirectUri: params.get("redirect_uri"),
          state: params.get("state"),
          nonce: params.get("nonce"),
          challenge: params.get("code_challenge"),
        } as SignInFlow;
        if (!redirects.includes(flow.redirectUri) || params.get("client_id") !== clientId ||
            params.get("response_type") !== "code" || params.get("code_challenge_method") !== "S256" ||
            !flow.state || !flow.nonce || !/^[A-Za-z0-9_-]{43}$/.test(flow.challenge ?? "")) {
          return json(400, { error: "invalid_request" });
        }
        if (params.get("prompt") === "none") {
          if (silentAccount) return authorize(flow, silentAccount);
          const callback = new URL(flow.redirectUri);
          callback.searchParams.set("state", flow.state);
          callback.searchParams.set("error", "login_required");
          return redirect(callback);
        }
        const id = random();
        pending.set(id, flow);
        const buttons = Object.entries(feedAccounts).map(([name, profile]) =>
          `<button type="submit" name="account" value="${name}">Continue as ${profile.displayName}</button>`).join("");
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return response.end(`<!doctype html><title>Fixture sign-in</title><form method="post"><input type="hidden" name="flow" value="${id}">${buttons}</form>`);
      }
      if (request.method === "POST" && url.pathname === "/authorize") {
        const form = await formBody(request);
        const id = form.get("flow")!;
        const flow = pending.get(id);
        const account = form.get("account") as FeedAccount;
        if (!flow || !Object.hasOwn(feedAccounts, account)) return json(400, { error: "invalid_request" });
        pending.delete(id);
        return authorize(flow, account);
      }
      if (request.method === "POST" && url.pathname === "/token") {
        const form = await formBody(request);
        const code = form.get("code")!;
        const flow = codes.get(code);
        if (form.get("client_id") !== clientId || form.get("client_secret") !== clientSecret) {
          return json(401, { error: "invalid_client" });
        }
        if (!flow || form.get("grant_type") !== "authorization_code" || form.get("redirect_uri") !== flow.redirectUri ||
            hash(form.get("code_verifier") ?? "", "base64url") !== flow.challenge) {
          return json(400, { error: "invalid_grant" });
        }
        codes.delete(code);
        const profile = feedAccounts[flow.account];
        const idToken = await new SignJWT({ nonce: flow.nonce, email: profile.email, email_verified: true, name: profile.displayName })
          .setProtectedHeader({ alg: "RS256", kid: key.kid })
          .setIssuer(issuer).setSubject(profile.subject).setAudience(clientId)
          .setIssuedAt().setExpirationTime("5m").sign(privateKey);
        exchanges++;
        return json(200, { id_token: idToken });
      }
      return json(404, { error: "not_found" });
    }
    void respond().catch(() => json(500, { error: "fixture_error" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { issuer, clientId, clientSecret, get exchanges() { return exchanges; }, async close() {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

export async function seedFeedFixture(pool: Pool) {
  const client = await pool.connect();
  try {
    const { rows: [database] } = await client.query("SELECT current_database() AS name");
    assert.match(database.name, /^transport_[a-f\d]{24}$/, "Use the disposable PostgreSQL fixture database");
    await client.query("BEGIN");
    const tenant = "transport-feed-team";
    const timestamp = Date.now() - 1000;
    await client.query("INSERT INTO tenants (id, name) VALUES ($1, 'Fixture Team')", [tenant]);
    const actors = {} as Record<FeedAccount, FeedActor>;
    for (const [account, profile] of Object.entries(feedAccounts)) {
      const id = `usr_${profile.subject}`;
      const token = `ahp_${random()}`;
      await client.query(
        `INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at, guest_since)
         VALUES ($1, $2, 'oidc', $3, $4, true, $5, $6, $6, $7)`,
        [id, tenant, profile.subject, profile.email, profile.displayName, timestamp, account === "guest" ? timestamp : null],
      );
      await client.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ($1, $2)", [tenant, id]);
      await client.query(
        "INSERT INTO publish_tokens (id, user_id, name, created_at) VALUES ($1, $2, 'Independent fixture reader', $3)",
        [hash(token), id, timestamp],
      );
      actors[account as FeedAccount] = { id, token };
    }

    const sites = {
      owned: Array.from({ length: 14 }, (_, index) => `fixture-owned-${String(index).padStart(2, "0")}`),
      collaborator: "fixture-collaboration",
      team: "fixture-team-doc",
      public: "fixture-public",
      unlisted: "fixture-unlisted",
      guestOwned: "fixture-guest-owned",
      revokedPin: "fixture-revoked-pin",
    };
    const folder = "fixture-owner-folder";
    let order = 0;
    const id = (slug: string) => `site_${slug}`;
    async function addSite(slug: string, title: string, { actor = "owner", visibility = "private", kind = "single", tags = [] }: {
      actor?: FeedAccount | null; visibility?: string; kind?: string; tags?: string[];
    } = {}) {
      const siteId = id(slug);
      const versionId = `ver_${slug}`;
      const now = timestamp + order++;
      await client.query(
        `INSERT INTO sites (id, slug, title, kind, visibility, owner_id, tenant_id, edit_token, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'fixture-private-edit-token', $8, $8)`,
        [siteId, slug, title, kind, visibility, actors[actor!]?.id ?? null, actor ? tenant : "anonymous", now],
      );
      await client.query(
        `INSERT INTO versions (id, site_id, entry, file_count, byte_size, source, created_at)
         VALUES ($1, $2, 'index.html', 1, 1, 'upload', $3)`, [versionId, siteId, now],
      );
      await client.query("UPDATE sites SET current_version_id=$1 WHERE id=$2", [versionId, siteId]);
      for (const tag of tags) {
        await client.query("INSERT INTO site_tags (site_id, tag, added_by, added_at) VALUES ($1, $2, $3, $4)",
          [siteId, tag, actors[actor!]?.id ?? null, now]);
      }
    }
    for (const [index, slug] of sites.owned.entries()) {
      const tags = index === 0 ? ["project:alpha", "review"] : index === 1 ? ["project:beta", "review"] : index === 2 ? ["project:alpha"] : [];
      await addSite(slug, `Owned ${slug.slice(-2)}`, { kind: index === 1 ? "folder" : "single", tags });
    }
    await addSite(sites.collaborator, "Collaborator handoff", { tags: ["review"] });
    await addSite(sites.team, "Team planning");
    await addSite(sites.public, "Public release", { visibility: "public", tags: ["review"] });
    await addSite(sites.unlisted, "Unlisted update", { visibility: "unlisted" });
    await addSite(sites.guestOwned, "Guest artifact", { actor: "guest" });
    await addSite(sites.revokedPin, "Hidden outside the feed", { actor: null });
    await client.query(
      `INSERT INTO role_bindings (id, subject_type, subject_user_id, resource_type, resource_site_id, role_id, created_by, created_at, updated_at)
       VALUES ('fixture-collaboration', 'user', $1, 'site', $2, 'editor', $3, $4, $4)`,
      [actors.collaborator.id, id(sites.collaborator), actors.owner.id, timestamp],
    );
    await client.query(
      `INSERT INTO role_bindings (id, subject_type, subject_tenant_id, resource_type, resource_site_id, role_id, created_by, created_at, updated_at)
       VALUES ('fixture-team', 'tenant', $1, 'site', $2, 'viewer', $3, $4, $4)`,
      [tenant, id(sites.team), actors.owner.id, timestamp],
    );
    await client.query(
      "INSERT INTO folders (id, user_id, name, sort, created_at, updated_at) VALUES ($1, $2, 'Fixture folder', 0, $3, $3)",
      [folder, actors.owner.id, timestamp],
    );
    await client.query("INSERT INTO folder_assignments (user_id, site_id, folder_id, updated_at) VALUES ($1, $2, $3, $4)",
      [actors.owner.id, id(sites.owned[0]), folder, timestamp]);
    for (const slug of [sites.owned[0], sites.revokedPin]) {
      await client.query("INSERT INTO user_site_pins (user_id, site_id, pinned_at) VALUES ($1, $2, $3)",
        [actors.owner.id, id(slug), timestamp]);
    }

    await client.query("COMMIT");
    return { actors, sites, folder };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
