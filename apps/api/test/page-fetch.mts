/** `fetch` of a page of the server mounted at `mount`: a write signed with a cookie carries the token of that cookie. */
export const pageFetch = (mount = "") => async (input: string | URL, init: RequestInit = {}) => {
  const headers = new Headers(init.headers), cookie = headers.get("cookie");
  if (cookie && /^(?:POST|PUT|PATCH|DELETE)$/.test(init.method ?? "GET")) {
    const scheme = headers.get("x-forwarded-proto");
    const answer = await fetch(new URL(mount + "/api/v1/auth/csrf", input), { headers: { cookie, ...(scheme && { "x-forwarded-proto": scheme }) } });
    const { token } = await answer.json() as { token: string | null };
    if (token) headers.set("reslope-csrf", token);
  }
  return fetch(input, { ...init, headers });
};
