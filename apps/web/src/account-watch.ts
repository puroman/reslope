import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { ACCOUNT_REFUSED, namePageAccount } from "@reslope/ui/page-account";

const RELOADED = "reslope:reloaded-for-account", UNSAVED = "reslope:change-not-saved";
/** When the server last refused to save something for the person of this page. */
let refusedAt = -Infinity;

/** The page belongs to this person, or with null to a visitor. The desktop app names the account of its window itself. */
export function nameAccount(id: string | null) { if (!import.meta.env.VITE_DESKTOP) namePageAccount(id); }

/** The page and the server agree again on who is signed in, or the person asks for another try. */
export function allowReload() { try { sessionStorage.removeItem(RELOADED); } catch { /* nothing was kept */ } }

/** Loads the page again for somebody else. False if that was just tried and did not help: the server's answers disagree, and the page would reload for ever. */
export function reloadForAccount(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 30_000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
    // Only that something was lost. Somebody else may be at the screen by then, so not what it was.
    if (performance.now() - refusedAt < 30_000) sessionStorage.setItem(UNSAVED, "1");
  } catch { /* Without storage a loop cannot be told from a second change. */ }
  window.location.reload();
  return true;
}

/** Whether the page was just loaded again because a change was refused. Answers once. */
export function lostChange(): boolean {
  try {
    const lost = sessionStorage.getItem(UNSAVED) !== null;
    sessionStorage.removeItem(UNSAVED);
    return lost;
  } catch { return false; }
}

/** Calls back whenever somebody else may have signed in: another tab said so, a write was refused, or the person returns to the page. */
export function watchAccount(check: (certain: boolean) => void): () => void {
  const changed = (event: StorageEvent) => { if (event.key === AUTH_CHANGE_KEY) check(true); }, look = () => check(false);
  const events = ["focus", "pageshow", ACCOUNT_REFUSED], refused = () => { refusedAt = performance.now(); };
  window.addEventListener("storage", changed);
  window.addEventListener(ACCOUNT_REFUSED, refused);
  for (const name of events) window.addEventListener(name, look);
  return () => {
    window.removeEventListener("storage", changed);
    window.removeEventListener(ACCOUNT_REFUSED, refused);
    for (const name of events) window.removeEventListener(name, look);
  };
}

/** The desktop app checks the session before each identity request. It can expire just after that check. */
export async function checkIdentity(request: typeof fetch, path: string, signal?: AbortSignal) {
  const read = async () => {
    const response = await request(path, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Identity unavailable");
    return response.json();
  };
  const body = await read();
  return import.meta.env.VITE_DESKTOP && body?.user === null ? read() : body;
}
