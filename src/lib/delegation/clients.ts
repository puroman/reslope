import type { OauthClientRecord } from "@/lib/types";
import { OauthError, SCOPES } from "./scopes";

export type Client = Omit<OauthClientRecord, "createdAt" | "lastUsedAt"> & { kind: "registered" | "metadata-document" | "app" };
// Every server knows its own app, so sign-in works with registration closed. Any program on
// the device can use this id: PKCE and a consent page on every request carry the protection.
const app: Client = { kind: "app", id: "reslope-app", name: "Reslope app", secretHash: null, tokenEndpointAuthMethod: "none",
  redirectUris: ["http://127.0.0.1/signed-in", "http://[::1]/signed-in", "dev.reslope.app:/signed-in"] };
/** The name in the list of connected apps. All devices share one client, and only a phone returns to the app's own scheme. */
export const listedName = ({ kind, name }: Client, redirectUri: string) =>
  kind !== "app" ? name : redirectUri.startsWith("http:") ? name + " (computer)" : name + " (phone)";

export interface Secrets {
  random(bytes: number): string;
  hash(value: string): string;
  equal(a: string, b: string): boolean;
}
interface Directory extends Secrets {
  now(): number;
  rules(): { clientHosts: ReadonlySet<string>; appSchemes: ReadonlySet<string> };
  getOauthClient(id: string): Promise<OauthClientRecord | null>;
  insertOauthClient(row: OauthClientRecord): Promise<void>;
  document(id: string, address: URL): Promise<{ body: unknown; control: string }>;
  cache: Map<string, { until: number; client: Client }>;
}

const native = /^(?:cursor|vscode|vscode-insiders|[a-z]{2,24}(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+):$/;
const loopback = new Set(["127.0.0.1", "[::1]", "localhost"]);
const invalid = (message: string, code = "invalid_client_metadata") => new OauthError(code, message);
const object = (input: unknown): input is Record<string, unknown> => !!input && typeof input === "object" && !Array.isArray(input);
const subset = (input: unknown, options: string[]) => input === undefined || (Array.isArray(input) && input.every(v => options.includes(v)));
const registered = ({ id, name, redirectUris, secretHash, tokenEndpointAuthMethod }: OauthClientRecord): Client =>
  ({ kind: "registered", id, name, redirectUris, secretHash, tokenEndpointAuthMethod });

function display(value: unknown, first: URL) {
  const name = typeof value === "string" && value.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return (name || first.hostname || first.protocol.slice(0, -1)).slice(0, 100);
}

export function directory(io: Directory) {
  function permits(url: URL) {
    const { clientHosts } = io.rules();
    return !clientHosts.size || (url.protocol === "https:" && Array.from(clientHosts).some(host =>
      url.hostname === host || url.hostname.endsWith("." + host)));
  }

  function callback(value: unknown) {
    const url = typeof value === "string" && value.length <= 2048 && URL.parse(value);
    if (!url || url.username || url.password || url.hash) return null;
    switch (url.protocol) {
      case "https:": return url.href;
      case "http:": return loopback.has(url.hostname) ? url.href : null;
      default: return native.test(url.protocol) || io.rules().appSchemes.has(url.protocol.slice(0, -1)) ? url.href : null;
    }
  }

  function match(addresses: string[], value: unknown) {
    const candidate = callback(value);
    if (!candidate) return null;
    const url = new URL(candidate);
    // The list of allowed hosts limits other clients, not the server's own app.
    if (addresses !== app.redirectUris && !permits(url)) return null;
    if (addresses.includes(candidate)) return candidate;
    // A local app may have to listen on a different port each time it starts.
    if (url.protocol !== "http:") return null;
    return addresses.some(address => {
      const saved = URL.parse(address);
      if (!saved || saved.protocol !== "http:") return false;
      saved.port = url.port;
      return saved.href === candidate;
    }) ? candidate : null;
  }

  function redirects(values: unknown, fromDocument: boolean) {
    const code = fromDocument ? "invalid_client" : "invalid_redirect_uri";
    if (!Array.isArray(values) || !values.length || values.length > 20) throw invalid("Provide 1 to 20 callback addresses", code);
    return values.map(value => {
      const address = callback(value);
      if (!address || (!fromDocument && !permits(new URL(address)))) throw invalid("The callback address is not permitted", code);
      return address;
    });
  }

  async function register(data: unknown) {
    if (!object(data)) throw invalid("Expected a registration object");
    const redirectUris = redirects(data.redirect_uris, false);
    const { token_endpoint_auth_method: method = "none", client_name } = data;
    if (method !== "none" && method !== "client_secret_basic" && method !== "client_secret_post") throw invalid("Unsupported client authentication method");
    const grants = ["authorization_code", "refresh_token"];
    if (!subset(data.grant_types, grants) || !subset(data.response_types, ["code"])) throw invalid("Unsupported grant or response type");
    const name = display(client_name, new URL(redirectUris[0]));
    const createdAt = io.now(), id = "ahc_" + io.random(16);
    const secret = method === "none" ? null : "ahs_" + io.random(32);
    await io.insertOauthClient({ id, name, redirectUris, createdAt, lastUsedAt: null,
      tokenEndpointAuthMethod: method, secretHash: secret && io.hash(secret) });
    return {
      client_name: name, redirect_uris: redirectUris, client_id: id, client_id_issued_at: Math.trunc(createdAt / 1000),
      token_endpoint_auth_method: method, scope: SCOPES.join(" "), response_types: ["code"], grant_types: grants,
      ...(secret && { client_secret: secret, client_secret_expires_at: 0 }),
    };
  }

  async function resolve(id: string): Promise<Client | null> {
    if (!id || id.length > 2048) return null;
    if (id === app.id) return app;
    if (id.startsWith("ahc_")) {
      const row = await io.getOauthClient(id);
      return row && registered(row);
    }
    const url = URL.parse(id);
    if (!url || url.protocol !== "https:" || url.pathname === "/" || url.username || url.password || url.hash) return null;
    if (!permits(url)) throw invalid("This client host is restricted", "invalid_client");
    const now = io.now(), hit = io.cache.get(id);
    if (hit && now < hit.until) return hit.client;
    const { body, control } = await io.document(id, url);
    if (!object(body) || body.client_id !== id) throw invalid("Expected client_id to equal the metadata URL", "invalid_client");
    const client: Client = { id, kind: "metadata-document", tokenEndpointAuthMethod: "none", secretHash: null,
      name: display(body.client_name, url), redirectUris: redirects(body.redirect_uris, true) };
    const seconds = /no-(?:cache|store)/i.test(control) ? 60 : Number(/max-age=(\d+)/i.exec(control)?.[1] ?? 300);
    io.cache.set(id, { client, until: now + 1000 * Math.min(86400, Math.max(60, seconds)) });
    return client;
  }

  async function authenticate(form: URLSearchParams, basic?: { id: string; secret: string }) {
    const id = form.get("client_id")?.trim() ?? "";
    const secret = basic?.secret ?? form.get("client_secret");
    const failure = new OauthError("invalid_client", "Check the client ID and credentials", 401);
    if (basic && id && basic.id !== id) throw failure;
    const client = await resolve(basic?.id || id).catch(error => { throw error instanceof OauthError ? failure : error; });
    if (!client || (client.secretHash && (!secret || !io.equal(io.hash(secret), client.secretHash)))) throw failure;
    return client;
  }
  return { register, resolve, match, callback, authenticate };
}
