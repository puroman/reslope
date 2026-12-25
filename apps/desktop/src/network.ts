import { createHash, randomBytes } from "node:crypto";
import type { Platform } from "@reslope/connections/sign-in";
import { createArtifactClient } from "@reslope/client";
import { session } from "electron";
import { read } from "./read";

/** For the shared sign-in. Its requests go through a session of their own, in memory and without cookies. */
export const platform: Platform = {
  send: (url, init) => session.fromPartition("sign-in").fetch(url, { ...init, credentials: "omit", cache: "no-store" }),
  randomBytes: length => new Uint8Array(randomBytes(length)),
  sha256: async bytes => new Uint8Array(createHash("sha256").update(bytes).digest()),
};

/** Asks a server with the cookies of a connection. Not through the answer that server-view.ts prepares for the page. */
export const fetchIn = (partition: string) => (url: string, init: RequestInit): Promise<Response> =>
  session.fromPartition(partition).fetch(url, { ...init, cache: "no-store", bypassCustomProtocolHandlers: true });

/** Whether the app can sign in to a server, and the server's release if it says one. Of the two, either can be too old for the other. */
export async function askSignIn(baseUrl: string) {
  const client = createArtifactClient({ baseUrl, fetch: (async (url: URL) => {
    const { status, body } = await read(url.href);
    return new Response(body, { status });
  }) as typeof fetch });
  const instance = await client.instance(), { apiVersions, release } = instance;
  if (apiVersions && !apiVersions.includes("1")) return { can: "too-new" as const };
  const can = await client.appSignIn(instance, "computer");
  // The interface needs a server of the same age, also where nobody signs in.
  return { can: can === "off" && !await client.hasFeature(instance, "app-session") ? "too-old" as const : can, release };
}
