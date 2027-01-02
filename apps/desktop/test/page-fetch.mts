/** `fetch` as a page in a person's browser does it: a write that a cookie signs carries the token of that cookie. */
export async function pageFetch(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers), cookie = headers.get("cookie");
  if (cookie && /^(?:POST|PUT|PATCH|DELETE)$/.test(init.method ?? "GET")) {
    const { token } = await (await fetch(new URL("/api/v1/auth/csrf", url), { headers: { cookie } })).json() as { token: string | null };
    if (token) headers.set("reslope-csrf", token);
  }
  return fetch(url, { ...init, headers });
}
