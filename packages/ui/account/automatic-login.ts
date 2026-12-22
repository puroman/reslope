import { mountPath } from "@reslope/contracts/mount-path";

const automaticAttemptKey = "reslope:sso-attempt:";

export function canStartAutomaticLogin(basePath: string): boolean {
  if (typeof window === "undefined" || (window.top && window.top !== window.self)) return false;
  return !/^\/(api|oauth|v1)(\/|$)/.test(window.location.pathname.slice(basePath.length));
}

export function tryAutomaticLogin(basePath: string): void {
  if (!canStartAutomaticLogin(basePath)) return;
  try {
    const key = automaticAttemptKey + mountPath(basePath, "/");
    const previous = Number(window.sessionStorage.getItem(key));
    if (previous && Date.now() - previous < 60_000) return;
    window.sessionStorage.setItem(key, String(Date.now()));
    const target = window.location.pathname + window.location.search + window.location.hash;
    window.location.replace(mountPath(basePath, "/api/auth/login?silent=1&return_to=" + encodeURIComponent(target)));
  } catch { /* without storage a redirect loop cannot be stopped, so sign in by hand */ }
}
