import { RequestError } from "@reslope/connections/requests";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { within } from "@/artifacts";
import { removeCopy } from "@/copies";
import type { Library } from "@/data";

/** `open`: the artifact can be asked for again. `slow`: too many tries, of all people together. */
export type Entered = "open" | "wrong" | "slow" | "unreachable" | "problem";

/** What a passcode has opened here since the app started. The requests keep the server's proof no longer than that. */
const unlocked = new Set<string>();
const key = ({ id }: Library, slug: string) => `${id} ${slug}`;

export const isUnlocked = (library: Library, slug: string) => unlocked.has(key(library, slug));

/** Asks the server once. The passcode is only in this request. Never throws. */
export async function enterPasscode(library: Library, slug: string, passcode: string, signal: AbortSignal): Promise<Entered> {
  let late = false;
  try {
    return await within(20_000, signal, async stop => {
      try {
        // As a form it would get a redirect, which no request follows.
        const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}/main-sharing/unlock`,
          { method: "POST", signal: stop, headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode }) });
        if (response.status === 200) {
          unlocked.add(key(library, slug));
          try { removeCopy(library.id, slug); } catch { /* It is there, but never updated. */ }
        }
        // Without a passcode by now, or gone. Asking for the artifact again tells which.
        if (response.status === 200 || response.status === 404) return "open";
        // A firewall also answers 403.
        return response.status === 403 && JSON.parse(new TextDecoder().decode(await readBytes(response, 64 * 1024)))?.code === "wrong" ? "wrong" : "problem";
      } finally { late = stop.aborted; }
    });
  } catch (error) {
    const reason = error instanceof RequestError && error.failure.reason;
    return reason === "busy" ? "slow" : late || reason === "offline" ? "unreachable" : "problem";
  }
}
