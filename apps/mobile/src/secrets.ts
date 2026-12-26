import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { jsonFile } from "@/files";

/** On an iPhone readable from the first unlock on, and never in a backup or on another phone. On Android that is always so. */
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
/** The entry with the names of all others, because the phone does not list them. */
const list = "names";
/** `pending` until the secrets of an earlier installation are gone. */
const installed = jsonFile("installed.json"), pending = '"pending"';

let clean = false;
/** What this run of the app has written. */
const written = new Set<string>();
let last: Promise<unknown> = Promise.resolve();

const names = async (): Promise<string[]> => JSON.parse(await SecureStore.getItemAsync(list) ?? "[]");
const setNames = (all: string[]) => SecureStore.setItemAsync(list, JSON.stringify(all), options);

/** An iPhone keeps the secrets of an app that was deleted. A new installation has none of its files, and starts without them. Android deletes both. */
async function forgetEarlier() {
  if (clean ||= Platform.OS !== "ios") return;
  // A file that the app cannot read seems to be missing too. Then the claim is refused, and nothing is deleted.
  if (installed.read() === null) installed.claim(pending);
  const state = installed.read();
  if (state === null) throw new Error("The app cannot read its files now");
  if (state === pending) {
    for (const name of [...await names(), list]) await SecureStore.deleteItemAsync(name);
    installed.write("{}");
  }
  clean = true;
}

/** One at a time, and none before the secrets of an earlier installation are gone. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = last.then(forgetEarlier).then(work);
  last = result.catch(() => {});
  return result;
}

// Also if this person never signs in. If it fails, the next use tries again.
inTurn(async () => {}).catch(() => {});

/** Removes the secrets of all other connections. Those of a sign-in that is being saved stay, although no list names it yet. */
export const keepSecretsOf = (ids: string[]) => inTurn(async () => {
  const all = await names(), old = all.filter(name => !written.has(name) && !ids.includes(name.slice(name.indexOf(".") + 1)));
  for (const name of old) await SecureStore.deleteItemAsync(name);
  if (old.length) await setNames(all.filter(name => !old.includes(name)));
});

/** The phone's secure store, the only place for a token or a cookie: one entry per connection and kind. */
export function secrets<T>(kind: string) {
  const name = (id: string) => `${kind}.${id}`;
  return {
    read: (id: string) => inTurn(async (): Promise<T | null> => JSON.parse(await SecureStore.getItemAsync(name(id)) ?? "null")),
    write: (id: string, secret: T) => inTurn(async () => {
      written.add(name(id));
      const all = await names();
      // First the name: a secret that no list names could never be found again.
      if (!all.includes(name(id))) await setNames([...all, name(id)]);
      await SecureStore.setItemAsync(name(id), JSON.stringify(secret), options);
    }),
    remove: (id: string) => inTurn(async () => {
      await SecureStore.deleteItemAsync(name(id));
      await setNames((await names()).filter(other => other !== name(id)));
    }),
  };
}
