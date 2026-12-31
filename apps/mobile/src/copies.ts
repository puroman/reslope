import { uuid } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";
import { leaveOutOfBackup } from "@/backup";
import { openCopy, type CopyIndex } from "@/copy";
import { offlineLimit } from "@/settings";

// What the phone keeps of artifacts: `copies/<account>/<copy>/`. A copy is there whole or not at all. It is made in the folder `loose`, moved out in one
// step, and moved back in to delete it. The start empties that folder, whatever ended the app before. Only names of our own are on the disk.
const all = new Directory(Paths.document, "copies"), loose = new Directory(Paths.document, "copies-loose");
const of = (account: string) => new Directory(all, account);

/** What the phone itself needs to go on. */
const spare = 200 * 1024 ** 2;

const about = z.strictObject({
  slug: z.string().regex(/^[\w-]{1,100}$/), title: z.string(), version: z.string().min(1),
  /** The artifact that the server authorized, if it supplied an id. */
  siteId: z.string().regex(/^[\w-]{1,100}$/).optional(),
  /** Of that version, if the app knew it. */
  number: z.int().optional(),
  /** What the original uses of its server. A copy gets nothing of it. */
  uses: z.array(z.string()),
  /** Whose copy it is, by the server's id. */
  person: z.string().min(1),
  size: z.int().min(0), keptAt: z.int(),
  /** Present only on a background snapshot. A manual offline version has its own lifetime. */
  pin: z.strictObject({ updatedAt: z.number(), version: z.string().optional() }).optional(),
  kind: z.enum(["single", "folder", "document"]).default("single"),
  /** The picture that its card had. The name is part of a file's. */
  cover: z.string().regex(/^[\w.-]{1,150}$/).optional(),
});
type About = z.infer<typeof about>;
export interface Copy extends About { account: string; name: string }

/** Copies that are being made. */
const parts = new Set<{ account: string; slug: string; pin: boolean; size: number; stop: AbortController }>();
/** How many bytes have come of the one that is being made. */
export const makingOf = (account: string, slug: string) => [...parts].find(part => part.account === account && part.slug === slug && !part.pin)?.size;
export function stopMaking(account: string, slug?: string, pin?: boolean) {
  for (const part of parts) if (part.account === account && (!slug || part.slug === slug) && (pin === undefined || pin === part.pin)) part.stop.abort();
}

/** One batch per library. Removing an account also cancels the pins still waiting for their turn. */
const batches = new Map<string, AbortController>();
export function beginPins(account: string) {
  batches.get(account)?.abort();
  const batch = new AbortController();
  batches.set(account, batch);
  return { signal: batch.signal, done: () => { if (batches.get(account) === batch) batches.delete(account); } };
}

export const isFull = () => Paths.availableDiskSpace < spare;
export class NoRoom extends Error {}

let turn = 0;
const listeners = new Set<() => void>();
/** Another number after each change of what is kept. */
export const copiesTurn = () => turn;
/** Hears of these changes, and of how far a copy is that is being made. */
export function subscribeCopies(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function tell(changed = false) {
  if (changed) turn++;
  for (const listener of listeners) listener();
}

/** Out of its place in one step. The rest can wait for the next start. Throws if the phone can neither move nor delete it. */
function throwAway(folder: Directory) {
  if (!folder.exists) return;
  const out = new Directory(loose, uuid.v4());
  try {
    loose.create({ intermediates: true, idempotent: true });
    folder.moveSync(out);
  } catch { folder.delete(); }
  tell(true);
  // Not `folder`: that is another object of the same place, or the new one, as the system likes.
  try { out.delete(); } catch { /* The next start does it. */ }
}

const folders = (folder: Directory) => folder.exists ? folder.list().filter(each => each instanceof Directory) : [];

/** Those that say what they are. One that the phone cannot read now is left alone. */
const copiesIn = (account: string) => folders(of(account)).flatMap(({ name }): Copy[] => {
  try { return [{ ...about.parse(JSON.parse(new File(of(account), name, "about.json").textSync())), account, name }]; } catch { return []; }
});

/** How many copies the phone has of an account, also while nobody is signed in to it. */
export const countCopies = (account: string) => copiesIn(account).filter(copy => !copy.pin).length;
/** What all of them take, for every account. */
export const usedByCopies = () => folders(all).flatMap(({ name }) => copiesIn(name)).reduce((sum, { size }) => sum + size, 0);

/** Those of which the server has another version, as it said since the app began. */
const outdated = new Set<string>();
export const isOutdated = ({ name }: Copy) => outdated.has(name);
export function setOutdated(copy: Copy, is: boolean) {
  if (is === isOutdated(copy)) return;
  if (is) outdated.add(copy.name); else outdated.delete(copy.name);
  tell(true);
}

/** What this person has kept with this account, the newest first. If somebody else has taken the account over, the earlier person's copies go. */
export function copiesOf(account: string, person: string) {
  const seen = new Set<string>();
  return copiesIn(account).sort((a, b) => b.keptAt - a.keptAt).filter(copy => {
    // Two of one artifact are left if the app ended between keeping the newer one and deleting the older.
    const key = copy.pin ? `pin/${copy.slug}` : copy.slug;
    const stays = copy.person === person && !seen.has(key);
    if (stays) seen.add(key); else dropCopy(copy);
    return stays;
  });
}

export const folderOf = ({ account, name }: Copy) => new Directory(of(account), name);

const dropCopy = (copy: Copy) => throwAway(folderOf(copy));

/** No copy of this artifact stays, and one that is being made does not arrive any more. Throws if the phone cannot do it. */
export function removeCopy(account: string, slug: string, pin?: boolean) {
  stopMaking(account, slug, pin);
  copiesIn(account).filter(copy => copy.slug === slug && (pin === undefined || Boolean(copy.pin) === pin)).forEach(dropCopy);
}

/** Nothing of an account stays, and nothing that is being made for it arrives any more. Throws if the phone cannot do it. */
export function dropCopies(account: string) {
  batches.get(account)?.abort();
  stopMaking(account);
  throwAway(of(account));
}

/** Deletes the copies of all other accounts. Only for a list that was read whole. */
export function keepCopiesOf(accounts: string[]) {
  for (const folder of folders(all)) if (!accounts.includes(folder.name)) throwAway(folder);
}

/** Only at the start, when nothing is being made. */
export function tidyCopies() {
  // What is in it, and not the folder: that is marked for the backup.
  try { if (loose.exists) for (const each of loose.list()) each.delete(); } catch { /* The next start tries again. */ }
}

/** Begins a new copy, one at a time of each artifact. `drop` belongs at its end in any case. */
export function beginCopy(account: string, slug: string, batch?: AbortSignal) {
  const pin = !!batch;
  if (batch?.aborted || [...parts].some(part => part.account === account && part.slug === slug && part.pin === pin && !part.stop.signal.aborted)) throw new Error("This one is being made already");
  const name = uuid.v4(), part = { account, slug, pin, size: 0, stop: new AbortController() }, { signal } = part.stop;
  const stop = () => part.stop.abort();
  const replaces = (copy: Copy) => copy.account === account && copy.slug === slug && Boolean(copy.pin) === pin;
  let counted = 0;
  // Never one object for longer: after a move it stands for the new place.
  const folder = () => new Directory(loose, name);
  const goesOn = () => { if (signal.aborted) throw new Error("This copy has ended"); };
  /** The one that this takes the place of does not count. */
  const count = (finish = false) => {
    const others = folders(all).flatMap(({ name }) => copiesIn(name)).filter(copy => !replaces(copy));
    // An automatic snapshot never displaces a deliberate save. Give the latter priority at the final, atomic step.
    let over = others.reduce((sum, copy) => sum + copy.size, part.size) - offlineLimit();
    if (isFull()) throw new NoRoom();
    if (over > 0) {
      const spare = pin ? [] : others.filter(copy => copy.pin).sort((a, b) => a.keptAt - b.keptAt);
      if (spare.reduce((sum, copy) => sum + copy.size, 0) < over) throw new NoRoom();
      if (finish) for (const copy of spare) {
        dropCopy(copy);
        over -= copy.size;
        if (over <= 0) break;
      }
    }
    counted = part.size;
  };
  for (const place of [all, loose]) {
    place.create({ intermediates: true, idempotent: true });
    leaveOutOfBackup(place);
  }
  folder().create({ intermediates: true, idempotent: true });
  batch?.addEventListener("abort", stop);
  parts.add(part);
  tell();
  return {
    /** The person has stopped it, the account is leaving, or the artifact was removed. */
    signal,
    /** Begins a file, and gives what adds to it. */
    file(number: number) {
      goesOn();
      const file = new File(folder(), String(number));
      file.writeSync(new Uint8Array());
      return (bytes: Uint8Array) => {
        goesOn();
        part.size += bytes.byteLength;
        if (!counted || part.size - counted > 4 * 1024 ** 2) count();
        file.writeSync(bytes, { append: true });
        tell();
      };
    },
    /** The last step, all at once: whoever may stop it has to do so before. */
    keep(index: CopyIndex, what: Omit<About, "slug" | "size" | "keptAt">) {
      goesOn();
      // Others may have come meanwhile.
      count(true);
      const older = copiesIn(account).filter(replaces), keptAt = Math.max(Date.now(), ...older.map(copy => copy.keptAt + 1));
      for (const [file, content] of Object.entries({ "copy.json": index, "about.json": about.parse({ ...what, slug, size: part.size, keptAt }) })) new File(folder(), file).writeSync(JSON.stringify(content));
      if (!openCopy(folder())) throw new Error("This copy would not open");
      of(account).create({ intermediates: true, idempotent: true });
      folder().moveSync(new Directory(of(account), name));
      tell(true);
      try { older.forEach(dropCopy); } catch { /* `copiesOf` finds it. */ }
    },
    drop() {
      batch?.removeEventListener("abort", stop);
      parts.delete(part);
      part.stop.abort();
      tell();
      try { if (folder().exists) folder().delete(); } catch { /* The next start does it. */ }
    },
  };
}
