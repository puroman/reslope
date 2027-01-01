import { linkedComment } from "@reslope/ui/comments/core/placement";

/** Only the current mounted reader can hand off. Never copy the query, fragment or a caller's redirect URL. */
export function mobileHandoff(page: URL, server: string, slug: string, account?: string) {
  const name = /^[\w-]{1,100}$/;
  if (page.protocol !== "https:" || page.username || page.password || !name.test(slug) ||
      page.origin + page.pathname.replace(/\/$/, "") !== server + "/s/" + slug ||
      page.searchParams.has("collection") || page.searchParams.has("browser")) return null;
  for (const params of [page.searchParams, new URLSearchParams(page.hash.slice(1))]) {
    for (const key of params.keys()) if (/^(t|edit|edit[_-]?token)$/i.test(key)) return null;
  }
  const target = new URL(server + "/s/" + slug);
  for (const key of ["version", "comments", "thread", "message"]) {
    const value = key === "thread" ? linkedComment(page.hash, page.search) : page.searchParams.get(key);
    if (value && name.test(value)) target.searchParams.set(key, value);
  }
  return "dev.reslope.app:/open?" + new URLSearchParams({ url: target.href, ...(account && { account }) });
}
