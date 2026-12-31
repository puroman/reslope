import { RequestError } from "@reslope/connections/requests";
import { z } from "zod";
import { readBytes } from "./answer";

// What a server says to a passcode. `test/app-requests.test.ts` reads the answers of the real one with this.

/** `open`: the artifact can be asked for again. `slow`: too many tries, of all people together. */
export type Entered = "open" | "wrong" | "slow" | "unreachable" | "problem";

/** The server says no to a passcode only in words. A firewall also answers 403, as a page or with a code of its own. */
const refused = z.object({ error: z.string(), code: z.undefined().optional() });

export async function readEntered(response: Response): Promise<Entered> {
  // 404: without a passcode by now, or gone. Asking for the artifact again tells which.
  if (response.status === 200 || response.status === 404) return "open";
  return response.status === 403 && refused.safeParse(JSON.parse(new TextDecoder().decode(await readBytes(response, 64 * 1024)))).success ? "wrong" : "problem";
}

/** `late`: the app has given up waiting. */
export function whyNotEntered(error: unknown, late: boolean): Entered {
  const reason = error instanceof RequestError && error.failure.reason;
  return reason === "busy" ? "slow" : late || reason === "offline" ? "unreachable" : "problem";
}
