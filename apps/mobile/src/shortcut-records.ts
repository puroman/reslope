import { launchIdentity, launchUrl, type LaunchTarget } from "@reslope/contracts/launch";
import { CryptoDigestAlgorithm, digest } from "expo-crypto";
import { Directory, Paths } from "expo-file-system";
import { connections } from "@/connections";
import type { Library } from "@/data";
import { jsonFile } from "@/files";

export type Saved = LaunchTarget & { versionId: string };

export const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
export const file = (key: string) => {
  if (!/^[0-9a-f]{32}$/.test(key)) throw new Error("Invalid shortcut");
  return jsonFile("shortcut-" + key + ".json");
};

// One refusal covers every shortcut for this artifact on this account and mount.
// A missing API after a server rollback must not delete a person's offline files.
export async function refusal({ server, account }: LaunchTarget) {
  const bytes = new TextEncoder().encode(JSON.stringify([server, account]));
  return jsonFile("shortcut-refused-" + hex(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes))) + ".json");
}

export function read(key: string): Saved | null {
  const text = file(key).read();
  if (!text || text.length > 8192) return null;
  const { server, id, account, versionId } = JSON.parse(text);
  if (typeof server !== "string" || typeof versionId !== "string" || !/^[\w-]{1,100}$/.test(versionId)) return null;
  launchUrl({ server, id, account });
  return { server, id, account, versionId };
}

async function sameAccount(subject: string, { id, account }: LaunchTarget) {
  const bytes = new TextEncoder().encode(launchIdentity(subject, id));
  return hex(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes))) === account;
}

/** Local library IDs may change after signing back in. Match the mount and the subject at that mount. */
export async function matches(library: Library, target: LaunchTarget) {
  if (library.baseUrl !== target.server) return false;
  const connection = await connections.get(library.id);
  return !!connection?.account.subject && connection.baseUrl === target.server && sameAccount(connection.account.subject, target);
}

function records() {
  const entries = new Map<string, Saved>();
  for (const item of new Directory(Paths.document).list()) {
    const key = /^shortcut-([a-f0-9]{32})\.json(?:\.new)?$/.exec(item.name)?.[1];
    if (!key || entries.has(key)) continue;
    try {
      const value = read(key);
      if (value) entries.set(key, value);
    } catch { /* One damaged record must not hide the others. */ }
  }
  return entries;
}

/** Retain the route for signing back in. Strip user-selected labels from the system picker and widget. */
export async function hideShortcutNames(id: string, reset?: (keys: string[]) => Promise<void>) {
  if (!reset) return;
  const connection = await connections.get(id);
  if (!connection?.account.subject) return;
  const keys: string[] = [];
  for (const [key, target] of records()) {
    if (target.server === connection.baseUrl && await sameAccount(connection.account.subject, target)) keys.push(key);
  }
  if (keys.length) await reset(keys);
}

/** A launcher can pin more than one copy of the same target, under different names. */
export function matchingKeys(key: string, target: LaunchTarget) {
  const keys = new Set([key]);
  try {
    for (const [other, saved] of records()) {
      if (saved.server === target.server && saved.id === target.id && saved.account === target.account) keys.add(other);
    }
  } catch { /* Always retire the shortcut that actually opened. */ }
  return keys;
}
