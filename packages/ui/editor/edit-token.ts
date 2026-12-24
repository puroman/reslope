import { useEffect, useSyncExternalStore } from "react";

/** Edit tokens this browser holds. One it was given with a link never replaces one it was issued. */
const STORE_EVENT = "reslope:store";

export const editTokenKey = (slug: string) => `sites:editToken:${slug}`;
const sharedTokenKey = (slug: string) => `sites:sharedToken:${slug}`;

function attempt<T>(read: () => T): T | null {
  try { return read(); } catch { return null; } // storage can be blocked, and editing works without it
}

function store(key: string, token: string) {
  attempt(() => {
    localStorage.setItem(key, token);
    window.dispatchEvent(new Event(STORE_EVENT));
  });
}

const stored = (slug: string) =>
  attempt(() => localStorage.getItem(editTokenKey(slug)) ?? localStorage.getItem(sharedTokenKey(slug)));

export function rememberEditToken(slug: string, token: string): void {
  store(editTokenKey(slug), token);
}

export function rememberSharedToken(slug: string, token: string): void {
  if (!attempt(() => localStorage.getItem(editTokenKey(slug)))) store(sharedTokenKey(slug), token);
}

function subscribe(changed: () => void): () => void {
  const events = [STORE_EVENT, "storage"];
  events.forEach(event => window.addEventListener(event, changed));
  return () => events.forEach(event => window.removeEventListener(event, changed));
}

/** Takes the token from `?t=` or from storage, trades it for a session grant and clears it from the address. */
export function useEditorToken(slug: string, request: typeof fetch, replaceUrl: (url: string) => void): { token: string | null; resolved: boolean } {
  const resolved = useSyncExternalStore(subscribe, () => true, () => false);
  const linked = useSyncExternalStore(subscribe, () => new URLSearchParams(window.location.search).get("t"), () => null);
  const token = useSyncExternalStore(subscribe, () => linked || stored(slug), () => null) || null;

  useEffect(() => {
    const receipt = linked || stored(slug);
    if (receipt) void request(`/api/v1/artifacts/${slug}/permissions`, { method: "POST", headers: { "x-edit-token": receipt } }).catch(() => {});
    if (!linked) return;
    rememberSharedToken(slug, linked);
    const url = new URL(window.location.href);
    url.searchParams.delete("t");
    replaceUrl(url.pathname + url.search + url.hash);
  }, [linked, slug, request, replaceUrl]);

  return { token, resolved };
}
