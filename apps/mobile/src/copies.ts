import { uuid } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";
import { leaveOutOfBackup } from "@/backup";
import { openCopy, type CopyIndex } from "@/copy";

// What the phone keeps of artifacts: `copies/<account>/<copy>/`. A copy is there whole or not at all. It is made in the folder `loose`, moved out in one
// step, and moved back in to delete it. The start empties that folder, whatever ended the app before. Only names of our own are on the disk.
const all = new Directory(Paths.document, "copies"), loose = new Directory(Paths.document, "copies-loose");
const of = (account: string) => new Directory(all, account);

/** For all accounts together. */
const limit = 1024 ** 3;
/** What the phone itself needs to go on. */
const spare = 200 * 1024 ** 2;

const about = z.strictObject({
  slug: z.string().regex(/^[\w-]{1,100}$/), title: z.string(), version: z.string().min(1),
  /** Of that version, if the app knew it. */
  number: z.int().optional(),
  /** What the original uses of its server. A copy gets nothing of it. */
  uses: z.array(z.string()),
  /** Whose copy it is, by the server's id. */
  person: z.string().min(1),
  size: z.int().min(0), keptAt: z.int(),
});
type About = z.infer<typeof about>;
export interface Copy extends About { account: string; name: string }

/** Copies that are being made. */
const parts = new Set<{ account: string; size: number; stop: AbortController }>();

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
export function tellOfCopies(changed: boolean) {
  if (changed) turn++;
  for (const listener of listeners) listener();
}

/** Out of its place in one step. The rest can wait for the next start. */
function throwAway(folder: Directory) {
  if (!folder.exists) return;
  loose.create({ intermediates: true, idempotent: true });
  const out = new Directory(loose, uuid.v4());
  folder.moveSync(out);
  tellOfCopies(true);
  // Not `folder`: that is another object of the same place, or the new one, as the system likes.
  try { out.delete(); } catch { /* The next start does it. */ }
}

const folders = (folder: Directory) => folder.exists ? folder.list().filter(each => each instanceof Directory) : [];

/** Those that say what they are. One that the phone cannot read now is left alone. */
const copiesIn = (account: string) => folders(of(account)).flatMap(({ name }): Copy[] => {
  try { return [{ ...about.parse(JSON.parse(new File(of(account), name, "about.json").textSync())), account, name }]; } catch { return []; }
});

/** What this person has kept with this account, the newest first. If somebody else has taken the account over, the earlier person's copies go. */
export function copiesOf(account: string, person: string) {
  const seen = new Set<string>();
  return copiesIn(account).sort((a, b) => b.keptAt - a.keptAt).filter(copy => {
    // Two of one artifact are left if the app ended between keeping the newer one and deleting the older.
    const stays = copy.person === person && !seen.has(copy.slug);
    if (stays) seen.add(copy.slug); else dropCopy(copy);
    return stays;
  });
}

export const folderOf = ({ account, name }: Copy) => new Directory(of(account), name);

export const dropCopy = (copy: Copy) => throwAway(folderOf(copy));

/** Nothing of an account stays, and nothing that is being made for it arrives any more. Throws if the phone cannot do it. */
export function dropCopies(account: string) {
  for (const part of parts) if (part.account === account) part.stop.abort();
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

/** Room for a new copy. `drop` belongs at its end in any case. */
export function beginCopy(account: string, slug: string) {
  const name = uuid.v4(), part = { account, size: 0, stop: new AbortController() }, { signal } = part.stop;
  // Never one object for longer: after a move it stands for the new place.
  const folder = () => new Directory(loose, name);
  // The one that this takes the place of does not count.
  const others = folders(all).flatMap(({ name }) => copiesIn(name)).reduce((sum, copy) => sum + (copy.account === account && copy.slug === slug ? 0 : copy.size), 0);
  const goesOn = () => { if (signal.aborted || !parts.has(part)) throw new Error("This copy has ended"); };
  for (const place of [all, loose]) {
    place.create({ intermediates: true, idempotent: true });
    leaveOutOfBackup(place);
  }
  parts.add(part);
  folder().create({ intermediates: true, idempotent: true });
  return {
    /** The account is leaving. */
    signal,
    size: () => part.size,
    /** Begins a file, and gives what adds to it. */
    file(number: number) {
      goesOn();
      if (Paths.availableDiskSpace < spare) throw new NoRoom();
      const file = new File(folder(), String(number));
      file.writeSync(new Uint8Array());
      return (bytes: Uint8Array) => {
        goesOn();
        part.size += bytes.byteLength;
        if (others + [...parts].reduce((sum, { size }) => sum + size, 0) > limit) throw new NoRoom();
        file.writeSync(bytes, { append: true });
      };
    },
    /** The last step, all at once: whoever may stop it has to do so before. */
    keep(index: CopyIndex, what: Omit<About, "slug" | "size" | "keptAt">) {
      goesOn();
      for (const [file, content] of Object.entries({ "copy.json": index, "about.json": about.parse({ ...what, slug, size: part.size, keptAt: Date.now() }) })) new File(folder(), file).writeSync(JSON.stringify(content));
      if (!openCopy(folder())) throw new Error("This copy would not open");
      const older = copiesIn(account).filter(copy => copy.slug === slug);
      of(account).create({ intermediates: true, idempotent: true });
      folder().moveSync(new Directory(of(account), name));
      tellOfCopies(true);
      try { older.forEach(dropCopy); } catch { /* `copiesOf` finds it. */ }
    },
    drop() {
      parts.delete(part);
      try { if (folder().exists) folder().delete(); } catch { /* The next start does it. */ }
    },
  };
}
