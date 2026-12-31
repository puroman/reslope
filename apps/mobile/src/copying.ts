import { ArtifactApiError } from "@reslope/client";
import type { PreviewAddress } from "@reslope/contracts/browser";
import { askAccess } from "@/access";
import { accountsNow, fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { about, previewAddress } from "@/artifacts";
import { connections } from "@/connections";
import { beginCopy, beginPins, copiesOf, folderOf, isFull, isOutdated, NoRoom, removeCopy, setOutdated } from "@/copies";
import { keptHeaders, openCopy, type CopyIndex } from "@/copy";
import { versionOf, type Artifact, type Library, type Unopened } from "@/data";
import { isUnlocked } from "@/passcodes";
import { sender } from "@/request";
import { fileIn } from "@/web-address";

/** Requests side by side. */
const workers = 4;
/** An address lives half an hour, and the copy can take longer. A file that is still coming then goes on. */
const renewAfter = 20 * 60_000;
/** Without a byte for this long, nothing more comes. */
const quiet = 30_000;
/** A list of 20,000 paths. */
const listSize = 8 * 1024 * 1024;
const hour = 60 * 60_000;

export type Keepable = Pick<Artifact, "slug" | "title" | "kind" | "cover"> & { number?: number };

class Refused extends Error {
  constructor(readonly reason: Unopened) { super(reason); }
}

/** Whose connection it is now, by the server's id. */
const personOf = async (id: string) => (await connections.get(id))?.account.subject;

/** The paths of a version's files. */
const listOf = (library: Library, slug: string, version: string, signal: AbortSignal) => about(signal, async stop => {
  const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}/export?manifest=1&version=${encodeURIComponent(version)}`, { signal: stop, headers: { accept: "application/json" } });
  if (response.status === 404) throw new ArtifactApiError(404, "The server names no files");
  const said = response.status === 200 ? JSON.parse(new TextDecoder().decode(await readBytes(response, listSize))) : undefined, files: unknown = said?.files;
  if (said?.slug !== slug || said.versionId !== version || !Array.isArray(files) || files.length > 20_000 || !files.every(path => typeof path === "string" && path)) throw new Error("This is no list of its files");
  return { files: [...new Set(files as string[])] };
});

/**
 * Keeps one version of an artifact on the phone, whole or not at all. An earlier copy stays until this one is complete. `stopMaking` ends it at once, and so
 * do signing out and removing the artifact's copy. Refused while one of it is being made. `number` is that version's, if it is known. Of a document it is only
 * the PDF that the server shows, so one without a PDF is refused, and so is what a passcode has opened. Never throws.
 */
export async function keepOffline(library: Library, { slug, title, kind, cover, number }: Keepable, version?: string, pin?: { updatedAt: number; signal: AbortSignal }): Promise<{ ok: true } | { ok: false; reason: Unopened | "room" | "stopped" }> {
  let copy: ReturnType<typeof beginCopy> | undefined;
  try {
    // Cards and lists can be older than the unlock. One that is being made then is ended by it.
    if (isUnlocked(library, slug)) throw new Refused("problem");
    copy = beginCopy(library.id, slug, pin?.signal);
    const { signal } = copy, making = copy;
    const person = await personOf(library.id);
    if (!person) throw new Refused("problem");

    let address: PreviewAddress | undefined, since = 0, asking: Promise<PreviewAddress> | undefined;
    const roots: string[] = [], root = ({ url }: PreviewAddress) => new URL(".", url).pathname;
    /** A new address of the same version. All who need one share it. */
    const renew = () => asking ??= (async () => {
      const wanted = address?.versionId ?? version, answer = await previewAddress(library, slug, signal, { version: wanted });
      if (!answer.ok) throw new Refused(answer.reason);
      if (wanted && answer.address.versionId !== wanted) throw new Refused("problem");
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
        signal.addEventListener("abort", give);
        try {
          if (signal.aborted) throw new Refused("problem");
          const response = await next(send(fileIn(from.url, path), { signal: wait.signal }).catch(() => { throw new Refused("unreachable"); }));
          if (response.status !== 200) return { status: response.status, to: response.headers.get("location") };
          const headers = keptHeaders.parse(Object.fromEntries(Object.keys(keptHeaders.shape).map(name => [name, response.headers.get(name)])));
          const file: CopyIndex["files"][number] = { path, size: 0, headers }, add = making.file(files.push(file) - 1), reader = response.body?.getReader();
          for (let part = reader && await next(reader.read()); part && !part.done; part = await next(reader!.read())) {
            add(part.value);
            file.size += part.value.byteLength;
          }
          return { status: 200 };
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", give);
          give();
        }
      };
      const used = address && Date.now() - since < renewAfter ? address : await renew(), first = await ask(used);
      // The address may have ended early. Somebody else may have a new one already.
      return first.status === 404 ? ask(used === address ? await renew() : address!) : first;
    }

    const { versionId, url, uses } = await renew(), list = await listOf(library, slug, versionId, signal);
    if (!list.ok) throw new Refused(list.reason);
    // `preview.pdf` is what the server has made of another kind of file. Its page around the PDF needs the server.
    const pdf = kind === "document" ? list.files.find(path => path === "preview.pdf") ?? list.files.find(path => /^original\/[^/]+\.pdf$/i.test(path)) : "";
    if (pdf === undefined) throw new Refused("problem");
    let start = pdf;
    const first = await load(start);
    // A package sends its address on to its first page.
    if (first.status === 307) {
      const to = new URL(first.to ?? "", url);
      start = decodeURIComponent(to.pathname.slice(root(address!).length));
      if (to.origin !== new URL(url).origin || !to.pathname.startsWith(root(address!)) || !list.files.includes(start)) throw new Refused("problem");
    } else if (first.status !== 200) throw new Refused("problem");
    const left = (pdf ? [] : list.files).values();
    await Promise.all(Array.from({ length: workers }, async () => {
      for (const path of left) {
        const { status } = await load(path);
        // What the server shows to nobody is not in the copy either: some files of a package, and of a website those with a dot in front.
        if (status !== 200 && status !== 415 && !(status === 400 && /(^|\/)\./.test(path))) throw new Refused("problem");
      }
    }));
    // Somebody else may have signed in to this server meanwhile. Nothing comes between this and the last step.
    if (await personOf(library.id) !== person || signal.aborted) throw new Refused("problem");
    copy.keep({ form: 1, server: library.baseUrl, roots, start, files }, { title, kind, cover, siteId: address?.artifactId, version: versionId, number, uses: uses ?? [], person, pin: pin && { updatedAt: pin.updatedAt, version } });
    return { ok: true };
  } catch (error) {
    if (copy?.signal.aborted) return { ok: false, reason: "stopped" };
    return { ok: false, reason: error instanceof Refused ? error.reason : error instanceof NoRoom || isFull() ? "room" : "problem" };
  } finally {
    copy?.drop();
  }
}

/** What the person of this account has kept, the newest first. Nothing while nobody is signed in. */
async function allCopies({ id }: Library) {
  const person = await personOf(id);
  return person && accountsNow()?.libraries.some(library => library.id === id && !library.expired) ? copiesOf(id, person) : [];
}

export const copiesFor = async (library: Library) => (await allCopies(library)).filter(copy => !copy.pin);
export const pinnedCopies = async (library: Library) => (await allCopies(library)).filter(copy => copy.pin);

/** Only the full library supplies this list. Refresh one pin at a time, leaving the last complete snapshot until its replacement opens. */
export async function cachePins(library: Library, pins: Artifact[]) {
  const batch = beginPins(library.id);
  try {
    const copies = await pinnedCopies(library);
    if (batch.signal.aborted) return;
    const wanted = new Set(pins.map(pin => pin.slug));
    for (const copy of copies) if (!wanted.has(copy.slug)) removeCopy(library.id, copy.slug, true);
    const stored = new Map(copies.map(copy => [copy.slug, copy]));
    for (const artifact of pins) {
      if (batch.signal.aborted) return;
      const { slug, updatedAt } = artifact, copy = stored.get(slug), version = versionOf(artifact);
      if (copy?.pin?.updatedAt === updatedAt && copy.pin.version === version && copy.title === artifact.title &&
          (version || !isOutdated(copy)) && openCopy(folderOf(copy))) continue;
      const result = await keepOffline(library, artifact, version, { updatedAt, signal: batch.signal });
      if (!result.ok && result.reason === "missing" && !batch.signal.aborted) await isGone(library, slug, batch.signal);
    }
  } catch { /* Retried on the next full feed. A storage error must not prevent opening the library. */ }
  finally { batch.done(); }
}

/** Asks the server about one artifact. If it is gone for this person, so are its copies. */
async function check(library: Library, slug: string, signal: AbortSignal) {
  const access = await askAccess(library, slug, signal);
  if (access.is === "gone") try { removeCopy(library.id, slug); } catch { /* The next check asks again. */ }
  return access;
}

/** For an open page. A no to one version says nothing about the others, so it takes no copy away. */
export const isGone = async (library: Library, slug: string, signal: AbortSignal, version?: string) => (await (version ? askAccess : check)(library, slug, signal, version)).is === "gone";

/** When the server last said of a copy that the person may have it. */
const allowed = new Map<string, number>();
let checking = false;

/** Deletes the copies of what the person may not open any more. Asks for one after the other, and after a yes not again for an hour. Never throws. */
export async function checkCopies() {
  if (checking) return;
  checking = true;
  try {
    for (const library of accountsNow()?.libraries ?? []) for (const copy of await allCopies(library)) {
      if (Date.now() - (allowed.get(copy.name) ?? -Infinity) < hour) continue;
      const access = await check(library, copy.slug, new AbortController().signal);
      // It will not say more about the others now.
      if (access.is === "silent") break;
      if (access.is !== "open") continue;
      allowed.set(copy.name, Date.now());
      setOutdated(copy, access.version !== copy.version);
    }
  } catch { /* The next time. */ } finally { checking = false; }
}

/** This person's copy of an artifact. */
export const copyFor = async (library: Library, slug: string) => (await copiesFor(library)).find(copy => copy.slug === slug);
