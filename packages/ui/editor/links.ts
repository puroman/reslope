/** Keeps the share link someone came in with, so the next page grants the same access. */
export function withShareContext(path: string): string {
  if (typeof window === "undefined") return path;
  const here = new URL(window.location.href), target = new URL(path, here.origin), token = here.searchParams.get("share");
  if (!token || target.origin !== here.origin) return path;
  target.searchParams.set("share", token);
  return target.pathname + target.search;
}

export function presentationLink(slug: string, version?: string, token?: string): string {
  const query = new URLSearchParams({ presentation: "1", ...(version && { version }) });
  return `/${token ? "v" : "s"}/${encodeURIComponent(token || slug)}?${query}`;
}
