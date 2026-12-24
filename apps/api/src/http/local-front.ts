import { errorResponse } from "@/lib/api-http";
import { resolveSession } from "@/lib/session";
import { standaloneErrorPage } from "@/lib/standalone-page";
import { apiOwns, routePath } from "./api-paths";
import type { Handler } from "./bun";

export type WebHandler = (request: {
  method: string; url: string; headers: Record<string, string>; encrypted: boolean; signal: AbortSignal;
}) => Promise<Response>;

const forwarding = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port"];
const withoutSession = /^\/(?:_web\/.*|healthz|favicon\.ico|manifest\.webmanifest)$/;

function locked() {
  const page = standaloneErrorPage({ title: "Library locked", heading: "Open this library from the app",
    message: "This window has no session. Quit Reslope and open it again.", actions: [] });
  return new Response(page, { status: 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store",
    "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": "frame-ancestors 'none'" } });
}

/** Everything a local server answers goes through here: one port for the API and the web app. */
export function localFront({ origin, api, web, openSession }: { origin: string; api: Handler; web: WebHandler; openSession: Handler }): Handler {
  const { host } = new URL(origin);
  return async request => {
    // A website whose name points at 127.0.0.1 reaches this port with its own name.
    if (request.headers.get("host") !== host) return new Response("Unknown host", { status: 400 });
    // No proxy stands in front, so nobody may claim another protocol or address.
    for (const name of forwarding) request.headers.delete(name);
    request.headers.set("x-real-ip", "127.0.0.1");

    const path = routePath(request);
    if (request.method === "POST") {
      if (path === "/api/v1/auth/local-session") return openSession(request);
      if (path === "/api/v1/auth/logout") {
        return Response.json({ error: "A local library has one owner, who stays signed in. Quit the app to end the session." }, { status: 409 });
      }
      if (/^\/(?:api\/v1\/device|oauth)\//.test(path)) {
        return Response.json({ error: "A local library has no browser sign-in for other programs. Create a personal token under Account." }, { status: 404 });
      }
    }
    if (path === "/api/auth/login") return new Response(null, { status: 303, headers: { location: "/" } });
    if (apiOwns(path)) return api(request);
    const { pathname, search } = new URL(request.url);
    try {
      if (!withoutSession.test(pathname) && !await resolveSession(request)) return locked();
    } catch (error) { return errorResponse(error); }
    return web({ method: request.method, url: pathname + search, headers: Object.fromEntries(request.headers),
      encrypted: false, signal: request.signal });
  };
}

/** Lets the web app read from the API inside the process, and still give up when its signal says so. */
export function inProcess(api: Handler) {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init), { signal } = request;
    signal.throwIfAborted();
    let abort!: () => void;
    const aborted = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); });
    signal.addEventListener("abort", abort, { once: true });
    try { return await Promise.race([api(request), aborted]); }
    finally { signal.removeEventListener("abort", abort); }
  };
}
