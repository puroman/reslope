import { authChangeCookie } from "@reslope/contracts/session-change";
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
    const prefix = authChangeCookie(location.protocol === "https:", "").name + "=";
    return document.cookie.split(";").map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
  } catch { return undefined; }
}
export function consumeLoginChange(signedIn: boolean, marker: string | undefined, cookiePath: string) {
  if (!marker || loginChangeMarker() !== marker) return;
  try {
    const secure = location.protocol === "https:", { name, path } = authChangeCookie(secure, cookiePath);
    document.cookie = `${name}=; Path=${path}; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`;
    if (marker === consumedLoginEvent) return;
    consumedLoginEvent = marker;
    if (signedIn) notifyAuthChange(marker);
  } catch { /* the hint is optional */ }
}
