import { createArtifactClient } from "@reslope/client";
import { createConnections, type Connection, type Secret } from "@reslope/connections";
import { checkServer as check, readAddress, shortAddress, type Found } from "@reslope/connections/check";
import { createRequests, type SessionCookie } from "@reslope/connections/requests";
import { createSignIn } from "@reslope/connections/sign-in";
import { uuid } from "expo";
import { CryptoDigestAlgorithm, digest, getRandomValues } from "expo-crypto";
import { openAuthSessionAsync } from "expo-web-browser";
import type { Checked, Library, SigningIn } from "@/data";
import { jsonFile } from "@/files";
import { ask, sender } from "@/request";
import { secrets } from "@/secrets";
import { allowsHttp } from "@/settings";

// One of each for the whole app. A second one could renew the same tokens, and that ends the sign-in.
const file = jsonFile("servers.json");

/** The person's servers. Signing in adds one. */
export const connections = createConnections({
  store: { read: async () => file.read(), write: async json => file.write(json) },
  secrets: secrets<Secret>("tokens"),
  createId: () => uuid.v4(),
});

const signIn = createSignIn({
  connections,
  platform: {
    // It asks only the server that the person signs in to. `sender` decides about http.
    send: (url, init) => sender(new URL(url).origin)(url, init),
    // Not `getRandomBytes`: in a development build it can fall back to `Math.random`.
    randomBytes: length => getRandomValues(new Uint8Array(length)),
    sha256: async bytes => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes)),
  },
});

/** Every request of an account: `createArtifactClient({ baseUrl, fetch: requests.fetchFor(id) })`. It says "offline" for all
    that `sender` refuses, so a screen first looks whether the connection is `insecure` and http is off. */
export const requests = createRequests({
  connections,
  signIn,
  network: {
    async send(id, url, init) {
      const connection = await connections.get(id);
      if (!connection) throw new Error("Nothing was sent: the connection is gone");
      return sender(connection.baseUrl)(url, init);
    },
    cookies: secrets<SessionCookie>("session"),
  },
});

/** Asks the server at an address as a person typed it whether the app can use it. Nothing is kept. */
export async function checkServer(typed: string): Promise<Checked> {
  const server = readAddress(typed, allowsHttp());
  if ("problem" in server) return server;
  let instance = "";
  const checked = await check(typed, server.allowInsecureHttp, async address => {
    const answer = await ask(server.baseUrl, address);
    instance = answer.body;
    return answer;
    // Without this one the app cannot show an artifact.
  }, ["preview-address"]);
  if ("problem" in checked) return checked;
  // It is told before a browser opens: some of these servers would show an error there and never return to the app.
  const client = createArtifactClient({ baseUrl: server.baseUrl, fetch: sender(server.baseUrl) as typeof fetch });
  const signsIn = await client.appSignIn(JSON.parse(instance), "phone");
  return signsIn === "ready" ? checked : { problem: signsIn === "off" ? "off" : "old", address: shortAddress(server) };
}

const library = ({ id, label, allowInsecureHttp }: Connection): Library => ({ id, name: label, insecure: allowInsecureHttp });

/** The library that the app opens with, or `null` if nobody is signed in. */
export async function currentLibrary(): Promise<Library | null> {
  try {
    const connection = await connections.current();
    // A new phone gets the list from the old one's backup, but not the secrets.
    return connection && await connections.readTokens(connection.id) ? library(connection) : null;
  } catch {
    return null;
  }
}

/** Where the browser returns to. The server knows exactly this address, with one slash. */
export const returnAddress = "dev.reslope.app:/signed-in";

/** Signs in to a server that the app can use. The attempt lives in memory: if the app was closed, the person starts again. */
export function signInTo({ baseUrl, allowInsecureHttp, name }: Found): SigningIn {
  const attempt = signIn.start({ baseUrl, allowInsecureHttp, redirectUri: returnAddress });
  return {
    async open() {
      const { address, finish } = await attempt;
      let back;
      // In a task of its own, Android would show an old tab again instead of this address.
      try { back = await openAuthSessionAsync(address, returnAddress, { createTask: false }); } catch { return { ok: false, reason: "no-browser" }; }
      if (back.type !== "success") return { ok: false, reason: "closed" };
      // An address came back, also after Cancel. Only `finish` knows what it means.
      const result = await finish(back.url);
      if (!result.ok) return result;
      const { connection, added } = result.value;
      if (!added) return { ok: true, value: library(connection) };
      // It is saved with the person's email as its name. If the phone cannot save another one now, the sign-in still counts.
      await connections.rename(connection.id, name).catch(() => {});
      return { ok: true, value: library({ ...connection, label: name }) };
    },
    cancel() { void attempt.then(({ cancel }) => cancel()); },
  };
}
