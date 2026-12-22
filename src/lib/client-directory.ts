import { randomBytes } from "node:crypto";
import { safeEqual, sha256hex } from "./crypto";
import { getOauthClient, insertOauthClient, touchOauthClient } from "./db-accounts";
import { directory, type Client } from "./delegation/clients";
import { OauthError } from "./delegation/scopes";
import { __setSafeFetchTransportForTests, safeFetch } from "./safe-fetch";
import { policy } from "./settings";

// Keep the Fetch bad ports list even though this transport uses a pinned HTTPS socket.
const blocked = new Set([
  0,1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,69,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,
  123,135,137,139,143,161,179,389,427,465,512,513,514,515,526,530,531,532,540,548,554,556,563,587,601,636,989,990,
  993,995,1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080,
]);

async function document(id: string, address: URL) {
  const allowedPort = Number(address.port || 443);
  const unavailable = new OauthError("invalid_client", "Client details could not be fetched securely");
  if (blocked.has(allowedPort)) throw unavailable;
  try {
    const result = await safeFetch(id, { allowedPort, allowedHost: address.hostname, maxBytes: 65536,
      timeoutMs: 5000, headers: { accept: "application/json" } });
    return { body: await result.json() as unknown, control: result.headers.get("cache-control") ?? "" };
  } catch { throw unavailable; }
}

const cache = new Map<string, { client: Client; until: number }>();
export function __setClientDocumentTransportForTests(value: Parameters<typeof __setSafeFetchTransportForTests>[0]) {
  __setSafeFetchTransportForTests(value);
  cache.clear();
}

export const secrets = {
  random: (bytes: number) => randomBytes(bytes).toString("base64url"),
  hash: sha256hex, equal: (a: string, b: string) => safeEqual(a, b),
};
export const clients = directory({ ...secrets, cache, document, getOauthClient, insertOauthClient,
  now: () => Date.now(), rules: () => policy.oauth });

export async function authenticateClient(request: Request, form: URLSearchParams) {
  const header = request.headers.get("authorization");
  if (header?.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString();
    const separator = decoded.indexOf(":");
    const read = (part: string) => { try { return decodeURIComponent(part); } catch { return part; } };
    if (separator >= 0) return clients.authenticate(form, { id: read(decoded.slice(0, separator)), secret: read(decoded.slice(separator + 1)) });
  }
  return clients.authenticate(form);
}

export function noteClientUse(client: Client, time: number) {
  if (client.kind === "registered") return touchOauthClient(client.id, time);
}
