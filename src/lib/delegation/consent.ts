import type { OauthAuthorization } from "@/lib/types";
import { listedName, type Client, type Secrets } from "./clients";
import { apiGrantedScopes, grantedScopes, matchesResource, normalizeResource, OauthError, parseScopeList, SCOPE_SESSION } from "./scopes";

interface Consent extends Secrets {
  now(): number;
  resolve(id: string): Promise<Client | null>;
  match(addresses: string[], candidate: unknown): string | null;
  noteClientUse(client: Client, when: number): Promise<void> | undefined;
  insertOauthAuthorization(row: OauthAuthorization): Promise<void>;
  getOauthAuthorization(id: string): Promise<OauthAuthorization | null>;
  consumeOauthAuthorization(id: string, when: number): Promise<boolean>;
  approveOauthAuthorization(id: string, user: string, answer: { codeHash: string; grantId: string; expiresAt: number; grantExpiresAt?: number | null }, when: number): Promise<boolean>;
}

const windowMs = 600_000, sessionCodeMs = 60_000;
const fields = ["client_id", "redirect_uri", "state", "response_type", "code_challenge", "code_challenge_method", "resource", "scope"];
/** A session opens everything a browser can do, which no personal token can. */
const needsBrowser = (scopes: string[]) => scopes.includes(SCOPE_SESSION);
const invalid = (title: string, message: string) => ({ kind: "invalid" as const, title, message });

function reply(address: string, state: string | null, issuer: string, result: Record<string, string>) {
  const target = new URL(address);
  for (const [name, value] of Object.entries(result)) target.searchParams.set(name, value);
  if (state !== null) target.searchParams.set("state", state);
  target.searchParams.set("iss", issuer);
  return { kind: "redirect" as const, location: target.href };
}

export function consent(io: Consent) {
  async function begin(query: URLSearchParams, issuer: string, account: string | null, by: "browser" | "approver" | "token") {
    for (const name of fields) {
      const values = query.getAll(name);
      if (values.length > 1 || values[0]?.length > 2048) return invalid("Invalid authorization request", "Check the length and number of " + name + " values.");
    }
    const id = query.get("client_id")?.trim();
    if (!id) return invalid("Invalid authorization request", "Specify a client_id.");
    const createdAt = io.now();
    const client = await io.resolve(id).catch(error => {
      if (error instanceof OauthError) return null;
      throw error;
    });
    if (!client) return invalid("Unknown application", "The server could not verify this application.");
    const redirectUri = io.match(client.redirectUris, query.get("redirect_uri"));
    if (!redirectUri) return invalid("Invalid redirect address", "The application must choose an allowed callback from its registration.");

    // Only a verified callback can receive state or an error.
    const state = query.get("state");
    const refuse = (error: string, error_description: string) => reply(redirectUri, state, issuer, { error, error_description });
    if (query.get("response_type") !== "code") return refuse("unsupported_response_type", "Ask for an authorization code");
    const codeChallenge = query.get("code_challenge") ?? "";
    if ((query.get("code_challenge_method") ?? "S256") !== "S256" || !/^[\w-]{43,128}$/.test(codeChallenge)) {
      return refuse("invalid_request", "Supply an S256 PKCE challenge");
    }
    const resource = normalizeResource(query.get("resource"), issuer);
    if (!resource) return refuse("invalid_target", "Choose the API or MCP resource for this issuer");
    const scope = query.get("scope");
    const scopes = resource === issuer + "/api" ? apiGrantedScopes(scope, client.kind === "app") : grantedScopes(scope);
    if (!scopes) return refuse("invalid_scope", "Check the requested scopes");
    if (!account) return { kind: "login" as const };
    if (by === "token") return invalid("Browser sign-in required", "Open the application request in a signed-in browser, or use a personal token with the power sign-ins.");
    if (by === "approver" && needsBrowser(scopes)) return invalid("Browser sign-in required", "This application asks for a full browser session. Only a person in a signed-in browser can allow that.");

    const requestId = io.random(32);
    await io.insertOauthAuthorization({
      id: requestId, userId: account, createdAt, expiresAt: createdAt + windowMs, resource, scope: scopes.join(" "),
      clientName: listedName(client, redirectUri), clientId: client.id, state, redirectUri, codeChallenge,
      grantId: null, codeHash: null, consumedAt: null, approvedAt: null, grantExpiresAt: null,
    });
    await io.noteClientUse(client, createdAt);
    const { host, protocol } = new URL(redirectUri);
    const returnKind = protocol === "https:" ? "web" : protocol === "http:" ? "loopback" : "native";
    return { kind: "consent" as const, requestId, scopes, clientName: client.name, returnKind,
      returnHost: returnKind !== "native" ? host : host ? protocol + "//" + host : protocol.slice(0, -1),
      clientHost: client.kind === "metadata-document" ? new URL(client.id).host : null };
  }

  /** `until` is the end of the personal token that answers, and null for a browser. The connection does not outlive it. */
  async function answer(id: string, user: string, issuer: string, allow: boolean, until: number | null = null) {
    const expired = new OauthError("invalid_request", "Start a new authorization request from the app.");
    const now = io.now(), row = id && await io.getOauthAuthorization(id);
    if (!row || row.userId !== user || !matchesResource(row.resource, issuer) || now >= row.expiresAt ||
        row.consumedAt !== null || row.approvedAt !== null) throw expired;
    if (!allow) {
      await io.consumeOauthAuthorization(id, now);
      return reply(row.redirectUri, row.state, issuer, { error: "access_denied", error_description: "Permission declined" });
    }
    const session = needsBrowser(parseScopeList(row.scope));
    if (session && until !== null) throw new OauthError("access_denied", "Only a person in a signed-in browser can allow a full browser session.", 403);
    const code = io.random(32);
    const lifetime = session ? sessionCodeMs : windowMs;
    const approved = { codeHash: io.hash(code), expiresAt: now + lifetime, grantId: "grant_" + io.random(16), grantExpiresAt: until };
    if (!await io.approveOauthAuthorization(id, user, approved, now)) throw expired;
    return reply(row.redirectUri, row.state, issuer, { code });
  }
  return { begin, answer };
}
