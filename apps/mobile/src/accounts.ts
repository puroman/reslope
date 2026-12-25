import type { Connection } from "@reslope/connections";
import type { Found } from "@reslope/connections/check";
import { openAuthSessionAsync } from "expo-web-browser";
import { useSyncExternalStore } from "react";
import { connections, signIn } from "@/connections";
import type { Accounts, Library, SigningIn } from "@/data";

let accounts: Accounts | undefined;
let arrivals = 0;
const listeners = new Set<() => void>();

function show(next: Accounts) {
  accounts = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const library = ({ id, label, baseUrl, allowInsecureHttp, account: { displayName, email = "" } }: Connection): Library =>
  ({ id, name: label, baseUrl, person: displayName || email || label, email, insecure: allowInsecureHttp });

/** Reads who is signed in from the phone. Once, when the app starts. */
export async function loadAccounts() {
  try {
    const all = await connections.list(), last = await connections.current();
    // A new phone gets the list from the old one's backup, but not the secrets.
    const tokens = await Promise.all(all.map(({ id }) => connections.readTokens(id).catch(() => null)));
    const libraries = all.filter((_, index) => tokens[index]).map(library);
    show({ libraries, current: libraries.find(({ id }) => id === last?.id) ?? libraries[0] });
  } catch {
    show({ libraries: [] });
  }
}

/** `undefined` for a moment, while the phone reads what it has kept. */
export const accountsNow = () => accounts;

export const useAccounts = () => useSyncExternalStore(subscribe, accountsNow);

/** Shown at once and kept after that. A phone that cannot keep it opens with the earlier one next time. */
function bring(libraries: Library[], current: Library, arrival?: number) {
  show({ libraries, current, arrival });
  void connections.setCurrent(current.id).catch(() => {});
}

export function openLibrary(id: string) {
  const { libraries = [], current } = accounts ?? {}, next = libraries.find(library => library.id === id);
  if (next && next !== current) bring(libraries, next);
}

/** Where the browser returns to. The server knows exactly this address, with one slash. */
export const returnAddress = "dev.reslope.app:/signed-in";

/** Signs in to a server that the app can use. The attempt lives in memory: if the app was closed, the person starts again. */
export function signInTo({ baseUrl, allowInsecureHttp, name }: Found): SigningIn {
  // The browser is still signed in with the account that is here already, and would take it again without a question.
  const chooseAccount = accounts?.libraries.some(library => library.baseUrl === baseUrl);
  const attempt = signIn.start({ baseUrl, allowInsecureHttp, redirectUri: returnAddress, chooseAccount });
  let cancelled = false;
  return {
    async open() {
      const { address, finish } = await attempt;
      let back;
      // In a task of its own, Android would show an old tab again instead of this address.
      try { back = await openAuthSessionAsync(address, returnAddress, { createTask: false }); } catch { return { ok: false, reason: "no-browser" }; }
      if (back.type !== "success") return { ok: false, reason: "closed" };
      // An address came back, also after Cancel. Only `finish` knows what it means.
      const result = await finish(back.url);
      if (!result.ok) return result;
      const { connection, added } = result.value;
      // It is saved with the person's email as its name. If the phone cannot save another one now, the sign-in still counts.
      if (added) await connections.rename(connection.id, name).catch(() => {});
      const signedIn = library(added ? { ...connection, label: name } : connection);
      const { libraries = [], current } = accounts ?? {}, known = libraries.some(({ id }) => id === signedIn.id);
      const all = known ? libraries.map(each => each.id === signedIn.id ? signedIn : each) : [...libraries, signedIn];
      if (cancelled && current) show({ ...accounts, libraries: all, current: current.id === signedIn.id ? signedIn : current });
      else bring(all, signedIn, ++arrivals);
      return { ok: true };
    },
    cancel() {
      cancelled = true;
      void attempt.then(({ cancel }) => cancel());
    },
  };
}
