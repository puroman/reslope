import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { ACCOUNT_REFUSED, namePageAccount } from "@reslope/ui/page-account";

const RELOADED = "reslope:reloaded-for-account";

/** The page belongs to this person, or with null to a visitor. The desktop app names the account of its window itself. */
export function nameAccount(id: string | null) { if (!import.meta.env.VITE_DESKTOP) namePageAccount(id); }

/** The page and the server agree again on who is signed in, or the person asks for another try. */
export function allowReload() { try { sessionStorage.removeItem(RELOADED); } catch { /* nothing was kept */ } }

/** Loads the page again for somebody else. False if that was just tried and did not help: the server's answers disagree, and the page would reload for ever. */
export function reloadForAccount(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 30_000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch { /* Without storage a loop cannot be told from a second change. */ }
  window.location.reload();
  return true;
}

/** Calls back whenever somebody else may have signed in: another tab said so, a write was refused, or the person returns to the page. */
export function watchAccount(check: (certain: boolean) => void): () => void {
  const changed = (event: StorageEvent) => { if (event.key === AUTH_CHANGE_KEY) check(true); }, look = () => check(false);
  const events = ["focus", "pageshow", ACCOUNT_REFUSED];
  window.addEventListener("storage", changed);
  for (const name of events) window.addEventListener(name, look);
  return () => {
    window.removeEventListener("storage", changed);
    for (const name of events) window.removeEventListener(name, look);
  };
}
