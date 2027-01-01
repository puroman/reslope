import { lookupPath, readLaunchLookup, type LaunchTarget } from "@reslope/contracts/launch";
import type { BrowserRequestOptions, createArtifactClient } from "@reslope/client";
import { ArtifactApiError } from "@reslope/client/error";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import type { LaunchResult } from "./presentation";

/** On the server both reads use the same session. The desktop app checks again after reading, before displaying anything. */
export function launchReader(api: ReturnType<typeof createArtifactClient>, base: string, send = fetch) {
  return async (target: LaunchTarget, request: Request, options: BrowserRequestOptions): Promise<LaunchResult> => {
    const denied = async (): Promise<LaunchResult> => {
      const identity = await api.browserIdentity(options).catch(() => null);
      if (!identity) return { state: "offline" };
      return { state: "denied", signedIn: Boolean(identity.user), canSignIn: identity.oidcEnabled };
    };
    try {
      const headers = new Headers({ accept: "application/json" });
      if (options.credential) {
        headers.set("cookie", options.credential.cookie);
        headers.set("x-forwarded-proto", options.credential.protocol);
      }
      async function check() {
        const response = await send(new URL(base + lookupPath(target)), {
          headers, redirect: "error", credentials: import.meta.env.VITE_DESKTOP ? "same-origin" : "omit",
          cache: "no-store", signal: options.signal,
        });
        if (!response.ok) throw new ArtifactApiError(response.status, "Unable to open shortcut");
        return readLaunchLookup(await response.json(), target);
      }
      const lookup = await check();
      if (!lookup) return await denied();
      const artifact = await api.artifact(lookup.slug, { ...options, controls: "reader", readerHeaders: request.headers });
      if (artifact.discussion?.siteId !== target.id || !artifact.discussion.userId || artifact.version.id !== lookup.versionId) return await denied();
      if (import.meta.env.VITE_DESKTOP) {
        const confirmed = await check();
        if (confirmed?.slug !== lookup.slug || confirmed.versionId !== lookup.versionId) return await denied();
      }
      return { state: "ready", artifact, readerBinding: browserRandomId() };
    } catch (error) {
      if (error instanceof ArtifactApiError && [401, 403, 404, 410].includes(error.status)) return await denied();
      return { state: "offline" };
    }
  };
}
