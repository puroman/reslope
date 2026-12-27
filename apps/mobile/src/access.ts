import { z } from "zod";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { within } from "@/artifacts";
import { connections } from "@/connections";
import type { Library } from "@/data";

/** The server's own refusal. It says no more than that. */
const refusal = z.strictObject({ error: z.string(), code: z.string().optional() });

/**
 * What the server says now about this person and an artifact: they may open it (`version` is the one they would see), it is `gone` for them, or nothing
 * that counts. An open page closes and a kept copy is deleted for `gone`, so that has to come from the server itself and be about this person: no
 * network, a firewall's page, a redirect, a session that has ended and a server in trouble all say nothing. Never throws.
 */
export async function askAccess({ id, baseUrl }: Library, slug: string, signal: AbortSignal): Promise<{ is: "open"; version: string } | { is: "gone" | "unknown" }> {
  try {
    return await within(20_000, signal, async stop => {
      const person = (await connections.get(id))?.account.subject;
      const ask = async (path: string) => {
        const response = await fetchFor(id)(`${baseUrl}/api/v1/${path}`, { signal: stop, headers: { accept: "application/json" } });
        // Only the server repeats whom the request was for.
        if (!person || response.redirected || response.headers.get("reslope-account") !== person || !response.headers.get("content-type")?.startsWith("application/json")) return;
        return { status: response.status, said: JSON.parse(new TextDecoder().decode(await readBytes(response, 64 * 1024))) };
      };
      const answer = await ask(`artifacts/${encodeURIComponent(slug)}/preview-address`);
      if (answer?.status === 200 && typeof answer.said?.versionId === "string") return { is: "open", version: answer.said.versionId };
      if (answer?.status !== 404 || !refusal.safeParse(answer.said).success) return { is: "unknown" };
      // It says the same to nobody at all.
      const now = await ask("auth/me");
      return { is: now?.status === 200 && now.said?.user?.id === person ? "gone" : "unknown" };
    });
  } catch { return { is: "unknown" }; }
}
