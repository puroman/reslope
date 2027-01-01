import { createArtifactClient, readLooks, updateLook, type InstanceLook } from "@reslope/client";
import type { Connection } from "@reslope/connections";
import type { Found } from "@reslope/connections/check";
import { RequestError } from "@reslope/connections/requests";
import { openAuthSessionAsync } from "expo-web-browser";
import { useSyncExternalStore } from "react";
import { connections, dropUnnamedSecrets, listIsNewer, requests, signIn } from "@/connections";
import { dropCopies } from "@/copies";
import { allowCovers, dropCovers } from "@/covers";
import { nameAmong, type Accounts, type Library, type SigningIn } from "@/data";
import { allowDrafts, dropDrafts } from "@/drafts";
import { jsonFile } from "@/files";
import { sender } from "@/request";
import { dropPictures } from "@/pictures";
import { dropPins } from "@/pins";
import { allowRecents, dropRecents } from "@/recents";
import { uploads } from "@/sending";
import { placement } from "@/native-shortcut";
import { hideShortcutNames } from "@/shortcut-records";

// Cleanup of OS labels must never keep a session alive when the person signs out.
const clearLabels = (id: string) => hideShortcutNames(id, placement.hideNames).catch(() => {});

const day = 86_400_000;

let accounts: Accounts | undefined;
let arrivals = 0;
/** When the sign-ins were last kept alive. */
let kept = 0;
/** Accounts that are being signed out, and sign-ins again, by the library's id. */
const leaving = new Map<string, Promise<boolean>>(), returning = new Map<string, SigningIn>();
const listeners = new Set<() => void>();

const lookFile = jsonFile("looks.json");
let looks = new Map<string, InstanceLook>();
const learning = new Map<string, AbortController>();

function saveLooks() {
  try { lookFile.write(JSON.stringify(Object.fromEntries(looks))); } catch { /* Keep the colors in memory. */ }
}

function learn(baseUrl: string) {
  if (learning.has(baseUrl)) return;
  const controller = new AbortController();
  learning.set(baseUrl, controller);
  const timer = setTimeout(() => controller.abort(), 10_000);
  // Public settings need no session. A timeout or a permission change leaves the cache alone.
  const client = createArtifactClient({ baseUrl, fetch: sender(baseUrl) as typeof fetch });
  void client.instance(controller.signal).then(instance => {
    if (controller.signal.aborted || !accounts?.libraries.some(each => each.baseUrl === baseUrl)) return;
    const next = new Map(looks);
    if (!updateLook(next, baseUrl, instance)) return;
    looks = next;
    saveLooks();
    show(accounts);
  }).catch(() => {}).finally(() => {
    clearTimeout(timer);
    if (learning.get(baseUrl) === controller) learning.delete(baseUrl);
  });
}

function show(next: Accounts) {
  accounts = next.unreadable ? next : { ...next, looks };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const library = ({ id, label, baseUrl, allowInsecureHttp, account: { displayName, email = "" } }: Connection, expired = false): Library =>
  ({ id, name: label, baseUrl, person: displayName || email || label, email, insecure: allowInsecureHttp, expired });

const find = (id: string) => accounts?.libraries.find(library => library.id === id);

/** Reads who uses this phone, when the app starts. */
export async function loadAccounts() {
  let all, last;
  try { [all, last] = [await connections.list(), await connections.current()]; } catch {
    return show({ libraries: [], unreadable: listIsNewer() ? "newer" : "now" });
  }
  // A new phone gets the list from the old one's backup, but not the secrets. If they are there and cannot be read now, nothing has ended.
  const expired = await Promise.all(all.map(({ id }) => connections.readTokens(id).then(tokens => !tokens, () => false)));
  const libraries = all.map((connection, index) => library(connection, expired[index]));
  for (const account of libraries) if (account.expired) void clearLabels(account.id);
  looks = readLooks(lookFile.read, libraries);
  show({ libraries, current: libraries.find(({ id }) => id === last?.id) });
  for (const { baseUrl } of libraries) learn(baseUrl);
  void keepAlive();
  greet();
  void dropUnnamedSecrets();
}

/** Nobody is signed in to this one any more. If the person has signed in again meanwhile, another object has taken its place. */
function expire(ended?: Library) {
  if (!ended || ended.expired || leaving.has(ended.id) || !accounts?.libraries.includes(ended)) return;
  void clearLabels(ended.id);
  const { libraries, current } = accounts, expired = { ...ended, expired: true };
  show({ ...accounts, libraries: libraries.map(each => each === ended ? expired : each), current: current === ended ? expired : current });
}

/** Every request of an account, as `requests.fetchFor`. If the server no longer knows the sign-in, the library says so. */
export const fetchFor = (id: string) => async (...request: Parameters<typeof fetch>) => {
  const asked = find(id);
  try { return await requests.fetchFor(id)(...request); } catch (error) {
    if (error instanceof RequestError && error.failure.reason === "signed-out") expire(asked);
    throw error;
  }
};

async function keepAlive() {
  kept = Date.now();
  await Promise.all((accounts?.libraries ?? []).map(async asked => {
    const result = await signIn.keepAlive(asked.id);
    if (!result.ok && result.reason === "signed-out") expire(asked);
  }));
}

/** The person came back to the app. It can have been open for days, or started before the phone was unlocked. */
export function comeBack() {
  if (accounts?.unreadable) void loadAccounts();
  else if (accounts && Date.now() - kept >= day) void keepAlive();
}

/** Opens the session of the library on the screen, and so learns whether its server still knows the sign-in. */
function greet() {
  const { id, baseUrl, expired } = accounts?.current ?? {};
  if (id && !expired) void fetchFor(id)(`${baseUrl}/api/v1/auth/me`).catch(() => {});
}

/** `undefined` for a moment, while the phone reads what it has kept. */
export const accountsNow = () => accounts;

export const useAccounts = () => useSyncExternalStore(subscribe, accountsNow);

/** Shown at once and kept after that. A phone that cannot keep it opens with the earlier one next time. */
function bring(libraries: Library[], current: Library, arrival?: number) {
  show({ libraries, current, arrival });
  learn(current.baseUrl);
  void connections.setCurrent(current.id).catch(() => {});
  greet();
}

export function openLibrary(id: string) {
  const next = find(id);
  if (accounts && next && next !== accounts.current) bring(accounts.libraries, next);
}

/** Deletes everything that the phone has of an account. What a later screen keeps of one goes here too. */
async function forget(id: string) {
  // First, as the server can take its time. From the next line on nothing more is kept for this account.
  dropCopies(id);
  const hiding = clearLabels(id);
  const ended = await requests.signOut(id);
  await hiding;
  if (!ended.ok) throw new Error("The phone could not delete the secrets");
  try {
    dropCovers(id);
    dropDrafts(id);
    dropPictures(id);
    dropPins(id);
    dropRecents(id);
    uploads.drop(id);
    await connections.remove(id);
  } catch (error) {
    allowCovers(id);
    allowDrafts(id);
    allowRecents(id);
    uploads.allow(id);
    throw error;
  }
  return ended.value.endedOnServer;
}

async function leave(id: string) {
  const library = find(id)!, { baseUrl } = library;
  let confirmed;
  try { confirmed = await forget(id); } catch {
    // Some of it can be gone already.
    await loadAccounts();
    return false;
  }
  const libraries = accounts!.libraries.filter(each => each.id !== id);
  if (!libraries.some(each => each.baseUrl === baseUrl)) {
    learning.get(baseUrl)?.abort();
    learning.delete(baseUrl);
    looks = new Map(looks);
    if (looks.delete(baseUrl)) saveLooks();
  }
  // Over another "Team", "Signed out of Team" would look as if nothing had happened.
  const left = { name: nameAmong(library, libraries), baseUrl, confirmed };
  if (accounts!.current?.id !== id) show({ ...accounts, libraries, left });
  else {
    // `connections` has chosen the same one.
    show({ libraries, current: libraries[0], left });
    greet();
  }
  return true;
}

/** Signs out on the server if that answers, and on the phone in any case. False if the phone could not delete it all. */
export function signOut(id: string): Promise<boolean> {
  const running = leaving.get(id);
  if (running || !find(id)) return running ?? Promise.resolve(true);
  // One that is still going on must not bring new tokens after the old ones are gone.
  returning.get(id)?.cancel();
  const work = leave(id).finally(() => leaving.delete(id));
  leaving.set(id, work);
  return work;
}

export function closeLeft() {
  if (accounts?.left) show({ ...accounts, left: undefined });
}

export async function serverRelease(id: string) {
  const { baseUrl } = find(id) ?? {};
  // It is the same for everybody, so it needs no session.
  return baseUrl && (await createArtifactClient({ baseUrl, fetch: fetchFor(id) as typeof fetch }).instance().catch(() => undefined))?.release || undefined;
}

/** Where the browser returns to. The server knows exactly this address, with one slash. */
export const returnAddress = "dev.reslope.app:/signed-in";

/** Signs in to a server that the app can use, or again to the library with this id. The attempt lives in memory: if the app
    was closed, the person starts again. */
export function signInTo({ baseUrl, allowInsecureHttp, name }: Found, again?: string): SigningIn {
  const start = (chooseAccount: boolean) => signIn.start({ baseUrl, allowInsecureHttp, redirectUri: returnAddress, connectionId: again, label: name, chooseAccount });
  // The browser is still signed in with the account that is here already, and would take it again without a question.
  let attempt = start(!again && accounts?.libraries.some(library => library.baseUrl === baseUrl) === true);
  let cancelled = false;
  const signingIn: SigningIn = {
    async open() {
      const { address, finish } = await attempt;
      let back;
      // In a task of its own, Android would show an old tab again instead of this address.
      try { back = await openAuthSessionAsync(address, returnAddress, { createTask: false, preferEphemeralSession: false }); } catch { return { ok: false, reason: "no-browser" }; }
      if (back.type !== "success") return { ok: false, reason: "closed" };
      // An address came back, also after Cancel. Only `finish` knows what it means.
      const result = await finish(back.url);
      // The next try has to ask which account, or the browser would take the same one again.
      if (!result.ok && result.reason === "wrong-account") attempt = start(true);
      if (!result.ok) return result;
      const { connection } = result.value, signedIn = library(connection);
      // What the phone has kept, not what the screen shows.
      const rows = await connections.list().catch(() => [connection]);
      // The person has signed it out meanwhile.
      if (!rows.some(({ id }) => id === signedIn.id)) return { ok: false, reason: "signed-out" };
      const { libraries = [], current } = accounts ?? {};
      const all = [...libraries.filter(({ id }) => !rows.some(row => row.id === id)), ...rows.map(row => row.id === signedIn.id ? signedIn : find(row.id) ?? library(row))];
      if (cancelled && current) show({ ...accounts, libraries: all, current: current.id === signedIn.id ? signedIn : current });
      else bring(all, signedIn, ++arrivals);
      return { ok: true };
    },
    cancel() {
      cancelled = true;
      void attempt.then(({ cancel }) => cancel());
    },
  };
  if (again) returning.set(again, signingIn);
  return signingIn;
}
