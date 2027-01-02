// Asks a service with the protocol of Google Safe Browsing about host names of sites. It gets the host names and nothing else.
import { z } from "zod";
import { config } from "./config";

const answer = z.object({ matches: z.array(z.object({ threatType: z.string(), threat: z.object({ url: z.string() }) })).default([]) });
type Ask = (url: string, init: RequestInit) => Promise<Response>;
let ask: Ask = fetch;
export function __setReputationForTests(replacement: Ask | null) { ask = replacement ?? fetch; }

/** What the service holds against each host name. Null without a service, or when it does not answer. */
export async function reputation(hosts: string[]): Promise<Map<string, string> | null> {
  const { url, key } = config.reputation;
  if (!config.cloud || !url || !hosts.length) return null;
  try {
    const address = new URL(url);
    if (key) address.searchParams.set("key", key);
    const response = await ask(address.href, { method: "POST", redirect: "error", signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      client: { clientId: "reslope", clientVersion: "1" },
      threatInfo: { threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE"], platformTypes: ["ANY_PLATFORM"], threatEntryTypes: ["URL"], threatEntries: hosts.map(host => ({ url: `https://${host}/` })) },
    }) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return new Map(answer.parse(await response.json()).matches.map(({ threatType, threat }) => [new URL(threat.url).hostname, threatType]));
  } catch (error) {
    // The address holds the key, so only the kind of error is logged.
    console.error("[sites] reputation:", (error as Error).name);
    return null;
  }
}
