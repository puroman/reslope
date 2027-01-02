import { CSRF_HEADER, CSRF_PATH } from "@reslope/contracts/csrf";

type Send = (request: Request) => Response | Promise<Response>;
const write = /^(?:POST|PUT|PATCH|DELETE)$/;

/** Sends requests as a page of the app does: a write signed with a cookie carries the token of that cookie. */
export const asPage = (send: Send, mount = "") => async (request: Request): Promise<Response> => {
  const cookie = request.headers.get("cookie");
  if (cookie && write.test(request.method) && !request.headers.has(CSRF_HEADER)) {
    const headers: Record<string, string> = { cookie }, scheme = request.headers.get("x-forwarded-proto"), host = request.headers.get("host");
    if (scheme) headers["x-forwarded-proto"] = scheme;
    if (host) headers.host = host;
    const answer = await send(new Request(new URL(mount + CSRF_PATH, request.url), { headers }));
    // A release before the token has no such address.
    const { token } = answer.ok ? await answer.json() as { token: string | null } : { token: null };
    if (token) request.headers.set(CSRF_HEADER, token);
  }
  return send(request);
};

/** The same over a socket, with the arguments of `fetch`. */
export const pageFetch = (mount = "") => (input: string | URL, init?: RequestInit) =>
  asPage(request => fetch(request), mount)(new Request(input, init));
