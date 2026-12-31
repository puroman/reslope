import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Connection } from "@reslope/connections";
import { cleanName } from "@reslope/connections/names";
import { launchIdentity, launchUrl, localLaunchKey, lookupPath, readLaunchLookup, shortcutIcons, ticketPath, type ShortcutIcon } from "@reslope/contracts/launch";
import { scheme } from "../browser-link";

export interface ShortcutInput {
  key: string;
  title: string;
  png: Uint8Array;
  executable: string;
  desktop: string;
  data: string;
}
export type Placement = "created" | "unsupported" | "cancelled";
interface Choice { slug: string; siteId?: string; title: string; icon: ShortcutIcon }
interface Saved { id: string; account: string; server: string | null }
interface Destination { key: string; title: string; icon: ShortcutIcon }
type Place = (destination: Destination) => Promise<Placement>;

/** The server in the app changes port every time. Only it can use a null server. */
export function belongsTo(target: Saved, connection: Pick<Connection, "baseUrl" | "account">, local: boolean) {
  if (local) return target.server === null;
  const subject = connection.account.subject;
  return !!subject && target.server === connection.baseUrl &&
    createHash("sha256").update(launchIdentity(subject, target.id)).digest("hex") === target.account;
}

export function selection(value: unknown): Choice | null {
  if (!value || typeof value !== "object") return null;
  const { title, slug, siteId, personalized, icon } = value as Partial<Choice & { personalized: boolean }>;
  if (typeof slug !== "string" || !/^[\w-]{1,100}$/.test(slug)) return null;
  if (siteId !== undefined && (typeof siteId !== "string" || !/^[\w-]{1,100}$/.test(siteId))) return null;
  const target = siteId ? { slug, siteId } : { slug };
  if (personalized !== true) return { title: "Reslope", icon: "reslope", ...target };
  if (typeof title !== "string" || title.length > 250 || !icon || !shortcutIcons.includes(icon)) return null;
  const name = cleanName(title);
  return name ? { title: name, icon, ...target } : null;
}

export async function readShortcut(data: string, text: string): Promise<Saved | null> {
  const key = localLaunchKey(text, scheme);
  if (!key) return null;
  try {
    const info = await readFile(join(data, "shortcuts", key + ".json"), "utf8");
    if (info.length > 6000) return null;
    const { server, id, account } = JSON.parse(info);
    if (server !== null && typeof server !== "string") return null;
    if (server !== null) launchUrl({ server, id, account });
    else lookupPath({ id, account });
    return { server, id, account };
  } catch { return null; }
}

/** Only the random key leaves the app. Keep the record before asking the OS, so even
 * an immediately opened shortcut can resolve. No names or artwork in the record. */
export async function saveShortcut(input: unknown, connection: Connection, local: boolean, data: string,
  lookup: (address: string) => Promise<unknown>, active: () => boolean, place: Place): Promise<Placement> {
  const choice = selection(input);
  if (!choice || !active()) return "cancelled";
  const result = readLaunchLookup(await lookup(connection.baseUrl + ticketPath(choice.slug)));
  if (!result || result.slug !== choice.slug || (choice.siteId && result.id !== choice.siteId)) throw new Error("Shortcut unavailable");
  const { id, account } = result;
  const target = { server: local ? null : connection.baseUrl, id, account };
  if (!belongsTo(target, connection, local)) throw new Error("The account changed");
  launchUrl({ server: connection.baseUrl, id, account });
  const key = randomBytes(16).toString("hex"), directory = join(data, "shortcuts");
  const file = join(directory, key + ".json");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(target), { mode: 0o600, flag: "wx", flush: true });
  let answer: Placement = "cancelled";
  try {
    if (active()) answer = await place({ key, title: choice.title, icon: choice.icon });
    return answer;
  } finally {
    if (answer !== "created") await rm(file, { force: true });
  }
}
