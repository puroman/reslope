import { cleanName } from "@reslope/connections/names";
import { RequestError } from "@reslope/connections/requests";
import { launchUrl, lookupPath, readLaunchLookup, shortcutIcons, ticketPath, type ShortcutIcon } from "@reslope/contracts/launch";
import { getRandomValues } from "expo-crypto";
import { accountsNow, fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { within } from "@/artifacts";
import { copiesFor } from "@/copying";
import { isUsable, type Library } from "@/data";
import { file, hex, matches, matchingKeys, read, refusal, type Saved } from "@/shortcut-records";
import { allowsHttp } from "@/settings";

export interface Source { library: Library; slug: string; title: string; siteId?: string }
export interface Choice { title: string; icon: ShortcutIcon; personalized: boolean }
export type Result = "requested" | { registered: string } | "unsupported";
export interface Placement {
  supported(): Promise<boolean>;
  request(key: string, choice: Choice): Promise<Result>;
  disable(key: string): Promise<void>;
  hideNames?(keys: string[]): Promise<void>;
}
export type Destination =
  | { state: "invalid" | "retry" | "missing" | "insecure" }
  | { state: "sign-in"; server: string; again?: Library }
  | { state: "read"; library: Library; siteId: string; slug: string; title: string; kind?: string; copyFirst?: boolean; versionId: string };

const here = (library: Library) => accountsNow()?.libraries.includes(library) && isUsable(library, allowsHttp());

async function ask(library: Library, path: string, signal: AbortSignal) {
  if (!here(library)) throw new Error("Library changed");
  return within(12_000, signal, async stop => {
    const response = await fetchFor(library.id)(library.baseUrl + path, { signal: stop, cache: "no-store", redirect: "error" }).catch(error => {
      // Only the lookup's own deadline, before an answer, counts as offline.
      // Never turn a navigation abort, sign-out or malformed answer into a copy.
      if (stop.aborted && !signal.aborted && error?.name === "AbortError") {
        throw new RequestError({ ok: false, reason: "offline" });
      }
      throw error;
    });
    if (response.status !== 200) return { status: response.status };
    const bytes = await readBytes(response, 16 * 1024);
    if (!bytes) throw new Error("Invalid shortcut response");
    return { status: response.status, data: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  });
}

/** Persist the private mapping before the OS can accept the request. Nothing supplied by the page is executable. */
export async function createShortcut(native: Placement, { library, slug, siteId }: Source, choice: Choice, signal: AbortSignal): Promise<Result> {
  if (!await native.supported()) return "unsupported";
  const { data } = await ask(library, ticketPath(slug), signal), found = readLaunchLookup(data);
  if (!found || found.slug !== slug || siteId && found.id !== siteId) throw new Error("Artifact changed");
  const target: Saved = { server: library.baseUrl, id: found.id, account: found.account, versionId: found.versionId };
  launchUrl(target);
  if (!await matches(library, target) || !here(library) || signal.aborted) throw new Error("Library changed");
  const title = choice.personalized ? cleanName(choice.title, 60) : "Reslope", icon = choice.personalized ? choice.icon : "reslope";
  if (!title || !shortcutIcons.includes(icon)) throw new Error("Invalid shortcut");
  const key = hex(getRandomValues(new Uint8Array(16))), record = file(key);
  record.claim(JSON.stringify(target));
  let keep = false;
  try {
    const result = await native.request(key, { title, icon, personalized: choice.personalized });
    keep = result !== "unsupported";
    if (keep && !here(library)) await native.hideNames?.([key]);
    return result;
  } finally {
    if (!keep) record.remove();
  }
}

export async function openShortcut(native: Placement, key: string, signal: AbortSignal): Promise<Destination> {
  let target;
  try { target = read(key); } catch { return { state: "invalid" }; }
  if (!target) return { state: "invalid" };
  const { id, server } = target, denied = await refusal(target), accounts = accountsNow();
  if (!accounts || accounts.unreadable) return { state: "retry" };
  for (const library of accounts.libraries) {
    if (!await matches(library, target)) continue;
    if (library.insecure && !allowsHttp()) return { state: "insecure" };
    if (library.expired) return { state: "sign-in", server, again: library };
    if (signal.aborted || !here(library)) return { state: "retry" };
    try {
      const { status, data } = await ask(library, lookupPath(target), signal);
      if (signal.aborted || !here(library)) return { state: "retry" };
      if (status === 401) return { state: "sign-in", server, again: library };
      if ([403, 404, 410].includes(status)) {
        // A refusal must also prevent the next offline launch, even if the copy still exists.
        const keys = matchingKeys(key, target);
        try { denied.write("true"); } catch { for (const other of keys) file(other).remove(); }
        await Promise.all([...keys].map(other => native.disable(other).catch(() => {})));
        return { state: "missing" };
      }
      const found = readLaunchLookup(data, target);
      if (!found || status !== 200) return { state: "retry" };
      const { title, kind } = data as { title?: unknown; kind?: unknown };
      const name = typeof title === "string" ? cleanName(title, 500) : "";
      denied.remove();
      if (target.versionId !== found.versionId) file(key).write(JSON.stringify({ ...target, versionId: found.versionId }));
      return { state: "read", library, siteId: id, slug: found.slug, title: name || "Reslope", versionId: found.versionId,
        kind: kind === "document" || kind === "single" || kind === "folder" ? kind : undefined };
    } catch (error) {
      if (signal.aborted) return { state: "retry" };
      if (error instanceof RequestError && error.failure.reason === "signed-out") return { state: "sign-in", server, again: library };
      // No fallback on a refusal, malformed response, wrong subject or missing session.
      if (error instanceof RequestError && error.failure.reason === "offline" && here(library) && denied.read() === null) {
        const copy = (await copiesFor(library)).find(c => c.siteId ? c.siteId === id : c.version === target.versionId);
        if (copy && here(library) && !signal.aborted && denied.read() === null) {
          return { state: "read", library, siteId: id, slug: copy.slug, title: copy.title, kind: copy.kind, versionId: copy.version, copyFirst: true };
        }
      }
      return { state: "retry" };
    }
  }
  return { state: "sign-in", server };
}
