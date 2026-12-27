import type { PreviewAddress } from "@reslope/contracts/browser";
import { askAccess } from "@/access";
import { accountsNow, fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { about, previewAddress } from "@/artifacts";
import { connections } from "@/connections";
import { beginCopy, copiesOf, dropCopy, NoRoom, tellOfCopies } from "@/copies";
import { keptHeaders, type CopyIndex } from "@/copy";
import type { Artifact, Library, Unopened } from "@/data";
import { sender } from "@/request";

/** Requests side by side. */
const workers = 4;
/** An address lives half an hour, and the copy can take longer. A file that is still coming then goes on. */
const renewAfter = 20 * 60_000;
/** Without a byte for this long, nothing more comes. */
const quiet = 30_000;
/** A list of 20,000 paths. */
const listSize = 8 * 1024 * 1024;
const hour = 60 * 60_000;

export type Keepable = Pick<Artifact, "slug" | "title" | "kind"> & { number?: number };

class Refused extends Error {
  constructor(readonly reason: Unopened) { super(reason); }
}

/** Whose connection it is now, by the server's id. */
const personOf = async (id: string) => (await connections.get(id))?.account.subject;

/** The paths of a version's files. */
const listOf = (library: Library, slug: string, version: string, signal: AbortSignal) => about(signal, async stop => {
  const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}/export?manifest=1&version=${encodeURIComponent(version)}`, { signal: stop, headers: { accept: "application/json" } });
  if (response.status === 404) throw new Refused("missing");
  const said = response.status === 200 ? JSON.parse(new TextDecoder().decode(await readBytes(response, listSize))) : undefined, files: unknown = said?.files;
  if (said?.slug !== slug || said.versionId !== version || !Array.isArray(files) || files.length > 20_000 || !files.every(path => typeof path === "string" && path)) throw new Error("This is no list of its files");
  return { files: [...new Set(files as string[])] };
});

/**
 * Keeps one version of an artifact on the phone, whole or not at all. An earlier copy stays until this one is complete. The signal ends it at once, and so
 * does signing out. `number` is that version's, if it is known. `onSize` hears how many bytes have come. Not for documents. Never throws.
 */
export async function keepOffline(library: Library, { slug, title, kind, number }: Keepable, version: string | undefined, signal: AbortSignal, onSize?: (bytes: number) => void): Promise<{ ok: true } | { ok: false; reason: Unopened | "room" | "stopped" }> {
  const stop = new AbortController(), end = () => stop.abort();
  let copy: ReturnType<typeof beginCopy> | undefined;
  try {
    if (kind === "document") throw new Refused("problem");
    const person = await personOf(library.id);
    if (!person) throw new Refused("problem");
    copy = beginCopy(library.id, slug);
    const { signal: leaves } = copy, making = copy;
    for (const each of [signal, leaves]) {
      each.addEventListener("abort", end);
      if (each.aborted) end();
    }

    let address: PreviewAddress | undefined, since = 0, asking: Promise<PreviewAddress> | undefined;
    const roots: string[] = [], root = ({ url }: PreviewAddress) => new URL(".", url).pathname;
    /** A new address of the same version. All who need one share it. */
    const renew = () => asking ??= (async () => {
      const answer = await previewAddress(library, slug, stop.signal, { version: address?.versionId ?? version });
      if (!answer.ok) throw new Refused(answer.reason);
      if (address && answer.address.versionId !== address.versionId) throw new Refused("problem");
      [address, since] = [answer.address, Date.now()];
      if (!roots.includes(root(address))) roots.push(root(address));
      return address;
    })().finally(() => { asking = undefined; });

    // No account goes with these: the address itself holds the key.
    const send = sender(library.baseUrl), files: CopyIndex["files"] = [];
    /** Loads a file under the next number, or gives where its address leads or why there is none. */
    async function load(path: string): Promise<{ status: number; to?: string | null }> {
      const ask = async (from: PreviewAddress): Promise<{ status: number; to?: string | null }> => {
        const wait = new AbortController(), give = () => wait.abort();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const silent = new Promise<never>((_, reject) => { wait.signal.addEventListener("abort", () => reject(new Refused("unreachable"))); });
        silent.catch(() => {});
        /** Not every system ends a request when told to. */
        const next = <T>(work: Promise<T>) => {
          clearTimeout(timer);
          timer = setTimeout(give, quiet);
          return Promise.race([work, silent]);
        };
        stop.signal.addEventListener("abort", give);
        try {
          if (stop.signal.aborted) throw new Refused("problem");
          const response = await next(send(new URL(root(from) + path.split("/").map(encodeURIComponent).join("/"), from.url), { signal: wait.signal }).catch(() => { throw new Refused("unreachable"); }));
          if (response.status !== 200) return { status: response.status, to: response.headers.get("location") };
          const headers = keptHeaders.parse(Object.fromEntries(Object.keys(keptHeaders.shape).map(name => [name, response.headers.get(name)])));
          const file: CopyIndex["files"][number] = { path, size: 0, headers }, add = making.file(files.push(file) - 1), reader = response.body?.getReader();
          for (let part = reader && await next(reader.read()); part && !part.done; part = await next(reader!.read())) {
            add(part.value);
            file.size += part.value.byteLength;
            onSize?.(making.size());
          }
          return { status: 200 };
        } finally {
          clearTimeout(timer);
          stop.signal.removeEventListener("abort", give);
          give();
        }
      };
      const used = address && Date.now() - since < renewAfter ? address : await renew(), first = await ask(used);
      // The address may have ended early. Somebody else may have a new one already.
      return first.status === 404 ? ask(used === address ? await renew() : address!) : first;
    }

    const { versionId, url, uses } = await renew(), list = await listOf(library, slug, versionId, stop.signal);
    if (!list.ok) throw new Refused(list.reason);
    let start = "";
    const first = await load("");
    // A package sends its address on to its first page.
    if (first.status === 307) {
      const to = new URL(first.to ?? "", url);
      start = decodeURIComponent(to.pathname.slice(root(address!).length));
      if (to.origin !== new URL(url).origin || !to.pathname.startsWith(root(address!)) || !list.files.includes(start)) throw new Refused("problem");
    } else if (first.status !== 200) throw new Refused("problem");
    const left = list.files.values();
    await Promise.all(Array.from({ length: workers }, async () => {
      for (const path of left) {
        const { status } = await load(path);
        // What the server shows to nobody is not in the copy either: some files of a package, and of a website those with a dot in front.
        if (status !== 200 && status !== 415 && !(status === 400 && /(^|\/)\./.test(path))) throw new Refused("problem");
      }
    }));
    // Somebody else may have signed in to this server meanwhile. Nothing comes between this and the last step.
    if (await personOf(library.id) !== person) throw new Refused("problem");
    copy.keep({ form: 1, server: library.baseUrl, roots, start, files }, { title, version: versionId, number, uses: uses ?? [], person });
    return { ok: true };
  } catch (error) {
    if (signal.aborted || copy?.signal.aborted) return { ok: false, reason: "stopped" };
    return { ok: false, reason: error instanceof NoRoom ? "room" : error instanceof Refused ? error.reason : "problem" };
  } finally {
    end();
    for (const each of [signal, copy?.signal]) each?.removeEventListener("abort", end);
    copy?.drop();
  }
}

/** What the person of this account has kept, the newest first. */
export async function copiesFor({ id }: Library) {
  const person = await personOf(id);
  return person ? copiesOf(id, person) : [];
}

/** When the server last said of a copy that the person may have it. */
const allowed = new Map<string, number>();
let checking = false;

/** Deletes the copies of what the person may not open any more. Asks for one after the other, and for each at most once an hour. Never throws. */
export async function checkCopies() {
  if (checking) return;
  checking = true;
  try {
    for (const library of accountsNow()?.libraries ?? []) if (!library.expired) for (const copy of await copiesFor(library)) {
      if (Date.now() - (allowed.get(copy.name) ?? -Infinity) < hour) continue;
      const { is } = await askAccess(library, copy.slug, new AbortController().signal);
      // It will not say more about the others now.
      if (is === "unknown") break;
      allowed.set(copy.name, Date.now());
      if (is === "gone") dropCopy(copy);
    }
  } catch { /* The next time. */ } finally { checking = false; }
}

/** What is being kept now. It goes on when the person leaves the artifact, and ends with the app. */
const making = new Map<string, { size: number; stop: AbortController }>();
const nameOf = ({ id }: Library, slug: string) => `${id} ${slug}`;

/** The same as `keepOffline`, for a screen: `makingOf` says how far it is, and `stopKeeping` ends it. */
export async function keep(library: Library, what: Keepable, version: string) {
  const name = nameOf(library, what.slug), own = { size: 0, stop: new AbortController() };
  if (making.has(name)) return { ok: false as const, reason: "stopped" as const };
  making.set(name, own);
  tellOfCopies(false);
  try {
    return await keepOffline(library, what, version, own.stop.signal, size => { own.size = size; tellOfCopies(false); });
  } finally {
    making.delete(name);
    tellOfCopies(false);
  }
}
export const makingOf = (library: Library, slug: string) => making.get(nameOf(library, slug))?.size;
export const stopKeeping = (library: Library, slug: string) => making.get(nameOf(library, slug))?.stop.abort();

/** This person's copy of an artifact. */
export const copyFor = async (library: Library, slug: string) => (await copiesFor(library)).find(copy => copy.slug === slug);

/** Whether the server itself says that the person may not open the artifact any more. Then their copy goes too. Never throws. */
export async function isGone(library: Library, slug: string, signal: AbortSignal) {
  const { is } = await askAccess(library, slug, signal);
  if (is !== "gone") return false;
  try {
    const copy = await copyFor(library, slug);
    if (copy) dropCopy(copy);
  } catch { /* `checkCopies` tries again. */ }
  return true;
}
