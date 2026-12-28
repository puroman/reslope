import { z } from "zod";
import { accountsNow, fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { within } from "@/artifacts";
import { connections } from "@/connections";
import type { Library } from "@/data";

/** The server's own refusal. It says no more than that. */
const refusal = z.strictObject({ error: z.string(), code: z.string().optional() });

type Access = { is: "open"; version: string } | { is: "gone" | "unknown" | "silent" };

/** The last question about each artifact, or about one version of it. */
const newest = new Map<string, Promise<Access>>();

/**
 * What the server says now about this person and an artifact: they may open it (`version` is the one they would see), it is `gone` for them, or nothing
 * that counts. That is `unknown`, or `silent` if it would say as little about any other. An open page closes and a kept copy is deleted for `gone`, so that
 * has to come from the server itself and be about this person: no network, a firewall's page, a redirect, a session that has ended and a server in trouble
 * all say nothing. A newer question about the same artifact answers for the older ones, and none counts after another sign-in. Never throws.
 */
export async function askAccess(library: Library, slug: string, signal: AbortSignal, version?: string): Promise<Access> {
  const page = `${encodeURIComponent(slug)}/preview-address${version ? `?v=${encodeURIComponent(version)}` : ""}`, key = `${library.id} ${page}`;
  newest.set(key, question(library, page, signal));
  let last, said;
  do said = await (last = newest.get(key)!); while (last !== newest.get(key));
  return accountsNow()?.libraries.includes(library) ? said : { is: "silent" };
}

async function question({ id, baseUrl }: Library, page: string, signal: AbortSignal): Promise<Access> {
  try {
    return await within(20_000, signal, async stop => {
      const person = (await connections.get(id))?.account.subject;
      const ask = async (path: string) => {
        const response = await fetchFor(id)(`${baseUrl}/api/v1/${path}`, { signal: stop, headers: { accept: "application/json" } });
        if (response.status === 401 || response.status === 429) throw new Error("It answers nobody now");
        // Only the server repeats whom the request was for.
        if (!person || response.redirected || response.headers.get("reslope-account") !== person || !response.headers.get("content-type")?.startsWith("application/json")) return;
        try { return { status: response.status, said: JSON.parse(new TextDecoder().decode(await readBytes(response, 64 * 1024))) }; } catch { return; }
      };
      const answer = await ask(`artifacts/${page}`);
      if (answer?.status === 200 && typeof answer.said?.versionId === "string") return { is: "open", version: answer.said.versionId };
      if (answer?.status !== 404 || !refusal.safeParse(answer.said).success) return { is: "unknown" };
      // It says the same to nobody at all.
      const now = await ask("auth/me");
      if (now?.status !== 200) return { is: "unknown" };
      return { is: now.said?.user?.id === person ? "gone" : "silent" };
    });
  } catch { return { is: "silent" }; }
}
