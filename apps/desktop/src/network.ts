import { createHash, randomBytes } from "node:crypto";
import type { Platform } from "@reslope/connections/sign-in";
import { createArtifactClient, instanceLook } from "@reslope/client";
import { app, autoUpdater, session } from "electron";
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

/** Gets the list of versions. GitHub sends the request on to another address of its own. The request says nothing about this computer, not even its language. */
export async function askVersions(url: string): Promise<unknown> {
  const versions = session.fromPartition("versions");
  versions.setUserAgent("Reslope", "en");
  const answer = await versions.fetch(url, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`The list of versions has the status ${answer.status}`);
  return answer.json();
}

/** Lets macOS download the newest version from the same list. It takes only an app that the same developer has signed. The headers are for the list. Those of the download come from macOS. */
export const loadUpdate = (url: string) => new Promise<void>((done, fail) => {
  autoUpdater.removeAllListeners();
  autoUpdater.on("error", fail);
  autoUpdater.on("update-not-available", () => fail(new Error("There is no newer version any more")));
  autoUpdater.on("update-downloaded", () => {
    // From here on macOS's updater takes this signal from Electron, and the app would end without a stop of the library.
    process.on("SIGTERM", () => app.quit());
    done();
  });
  autoUpdater.setFeedURL({ url, serverType: "json", headers: { "User-Agent": "Reslope", "Accept-Language": "en" } });
  autoUpdater.checkForUpdates();
});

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
  return { can: can === "off" && !await client.hasFeature(instance, "app-session") ? "too-old" as const : can, release, look: instanceLook(instance) };
}
