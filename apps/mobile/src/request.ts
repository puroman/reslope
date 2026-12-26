import { readAddress, type Answer } from "@reslope/connections/check";
import { fetch } from "expo/fetch";
import { readBytes, type Send } from "@/answer";
import { allowsHttp } from "@/settings";

/**
 * The only way out of the app: a `fetch` for one server. It sends no cookies, follows no redirect and refuses every
 * address outside that server. Both systems let the app use http everywhere, so whether the person allowed it is
 * decided here, anew for every request. Only http to the phone itself, such as `localhost`, needs no yes.
 * Both systems would also keep answers in a cache of all accounts together, which signing out does not clear.
 */
export function sender(server: string): Send {
  return async (address, init = {}) => {
    const allowed = readAddress(server, allowsHttp());
    if ("problem" in allowed) throw new Error(`Nothing was sent: the server's address is ${allowed.problem}`);
    const base = new URL(allowed.baseUrl), url = new URL(address);
    if (url.origin !== base.origin || !`${url.pathname}/`.startsWith(base.pathname.replace(/\/*$/, "/"))) {
      throw new Error("Nothing was sent: the address is not on this server");
    }
    const headers = { ...Object.fromEntries(new Headers(init.headers).entries()), "cache-control": "no-cache, no-store" };
    return fetch(url.href, { ...init, headers, credentials: "omit", redirect: init.redirect === "error" ? "error" : "manual" } as Parameters<typeof fetch>[1]);
  };
}

/** Asks a server that is not trusted yet, with a limit on time and size. An answer that is too long comes without its text. */
export async function ask(server: string, address: string, { time = 10_000, size = 64 * 1024 } = {}): Promise<Answer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), time);
  try {
    const response = await sender(server)(address, { signal: stop.signal, headers: { accept: "application/json" } });
    // Only a 200 says something that the app reads.
    return { status: response.status, body: response.status === 200 ? new TextDecoder().decode(await readBytes(response, size)) : "" };
  } finally {
    clearTimeout(timer);
    // Ends what is still coming in.
    stop.abort();
  }
}
