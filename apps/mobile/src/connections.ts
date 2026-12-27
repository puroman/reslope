import { createArtifactClient } from "@reslope/client";
import { createConnections, type Secret } from "@reslope/connections";
import { checkServer as check, readAddress, shortAddress } from "@reslope/connections/check";
import { createRequests, type SessionCookie } from "@reslope/connections/requests";
import { createSignIn, type Outcome, type SignIn } from "@reslope/connections/sign-in";
import { uuid } from "expo";
import { CryptoDigestAlgorithm, digest, getRandomValues } from "expo-crypto";
import { dropCopies, keepCopiesOf } from "@/copies";
import type { Checked } from "@/data";
import { jsonFile } from "@/files";
import { ask, sender } from "@/request";
import { keepSecretsOf, secrets } from "@/secrets";
import { allowsHttp } from "@/settings";

// One of each for the whole app. A second one could renew the same tokens, and that ends the sign-in.
const file = jsonFile("servers.json");

/** Whether a later version of the app has written the list. This one leaves it alone, so trying again does not help. */
export function listIsNewer() {
  try { return JSON.parse(file.read() ?? "{}").version > 1; } catch { return false; }
}

/** The person's servers. Signing in adds one. */
export const connections = createConnections({
  store: { read: async () => file.read(), write: async json => file.write(json) },
  secrets: secrets<Secret>("tokens"),
  createId: () => uuid.v4(),
});

/** Removes the secrets and the kept copies that no connection names, if the whole list can be read. They are left if the app ends while it saves a sign-in, because the list comes last. */
export async function dropUnnamedSecrets() {
  try {
    const ids = (await connections.list()).map(({ id }) => id), current = await connections.current();
    // These leave out what they cannot read, so the file has to say the same. No file is no empty list either: the phone says the same of one that it may not read.
    const { version, connections: all, currentId }: { version: number; connections: { id: string }[]; currentId: string | null } = JSON.parse(file.read() ?? "null");
    if (version !== 1 || currentId !== (current?.id ?? null) || all.length !== ids.length || all.some(({ id }, index) => id !== ids[index])) return;
    // At once: an account that comes later is not in this list.
    try { keepCopiesOf(ids); } finally { await keepSecretsOf(ids); }
  } catch { /* Such a list says nothing about anybody. The next start tries again. */ }
}

const signsIn = createSignIn({
  connections,
  platform: {
    // It asks only the server that the person signs in to. `sender` decides about http.
    send: (url, init) => sender(new URL(url).origin)(url, init),
    // Not `getRandomBytes`: in a development build it can fall back to `Math.random`.
    randomBytes: length => getRandomValues(new Uint8Array(length)),
    sha256: async bytes => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes)),
  },
});

/** A sign-in that its server has ended takes the kept copies with it. All who wait for one answer share it, so this hears it also if they gave up. A new
    sign-in comes after it: that one first ends the earlier one on the server. */
const heard = <T>(id: string, result: Outcome<T>) => {
  if (!result.ok && result.reason === "signed-out" && result.ended) try { dropCopies(id); } catch { /* The next renewal hears the same. */ }
  return result;
};
export const signIn: SignIn = {
  ...signsIn,
  openSession: (id, send) => signsIn.openSession(id, send).then(result => heard(id, result)),
  keepAlive: id => signsIn.keepAlive(id).then(result => heard(id, result)),
};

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
