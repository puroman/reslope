import { AUTH_CHANGE_COOKIE } from "@reslope/contracts/session-change";
export const AUTH_CHANGE_KEY = "reslope:auth-change";

export function notifyAuthChange(eventId?: string) {
  try {
    eventId ??= crypto.randomUUID();
    if (window.localStorage.getItem(AUTH_CHANGE_KEY) !== eventId) window.localStorage.setItem(AUTH_CHANGE_KEY, eventId);
  } catch { /* no storage: the focus check still notices account changes */ }
}
let consumedLoginEvent: string | undefined;
export function loginChangeMarker(): string | undefined {
  try {
    return document.cookie.split(";").map(part => part.trim())
      .find(part => part.startsWith(`${AUTH_CHANGE_COOKIE}=`))?.slice(AUTH_CHANGE_COOKIE.length + 1);
  } catch { return undefined; }
}
export function consumeLoginChange(signedIn: boolean, marker: string | undefined, cookiePath: string) {
  if (!marker || loginChangeMarker() !== marker) return;
  try {
    document.cookie = `${AUTH_CHANGE_COOKIE}=; Path=${cookiePath}; Max-Age=0; SameSite=Lax`;
    if (marker === consumedLoginEvent) return;
    consumedLoginEvent = marker;
    if (signedIn) notifyAuthChange(marker);
  } catch { /* the hint is optional */ }
}
