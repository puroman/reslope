import type { createConnections } from "./index";
import { matches } from "./server";
import type { Failure, Send, SignIn } from "./sign-in";
import { ConnectionError } from "./storage";

/** One session cookie, with the server and the person it is for. Keep it in the keychain or secure store. */
export interface SessionCookie { baseUrl: string; subject: string; cookie: string }

/** What the module reads of an answer. The caller gets the answer that the app's `fetch` gave. */
type Answer = Awaited<ReturnType<Send>>;

export interface Network<A extends Answer> {
  /**
   * The app's `fetch` for this connection. It must obey `redirect: "error"`. With `credentials: "include"` it uses a cookie
   * store that belongs to this connection alone.
   */
  send(id: string, url: string, init: RequestInit): Promise<A>;
  /** Only for a `send` without a cookie store. The module then adds the cookie itself, and `credentials` is always "omit". */
  cookies?: {
    read(id: string): Promise<SessionCookie | null>;
    write(id: string, cookie: SessionCookie): Promise<void>;
    remove(id: string): Promise<void>;
  };
}

/** Why there is no answer. An answer of the server, also a refusal, is returned as with any `fetch`. */
export class RequestError extends Error {
  readonly failure: Failure;
  /** The server may have carried out this write. Look before you send it again. */
  readonly unconfirmed: boolean;
  constructor(failure: Failure, unconfirmed = false) {
    super("Request failed: " + failure.reason);
    this.name = "RequestError";
    this.failure = failure;
    this.unconfirmed = unconfirmed;
  }
}

interface Account {
  baseUrl: string;
  subject: string;
  stop: AbortController;
  cookie?: string;
  /** A session was good or opened since the app started. */
  ready: boolean;
  opened: number;
  checking?: Promise<void>;
}

/** The server's advice when it does not say how long, as for signing in. */
const defaultWait = 60;
/**
 * What a read gets without a session: 401, or 403 and 404 where the server does not say what exists. A good session can get them
 * too, so `openSession` asks the server who is signed in before it opens another.
 */
const maybeEnded = [401, 403, 404];
/** Reads that answer 200 to an anonymous visitor, with "nobody" or "denied". They need a good session first, like writes. */
const answersAnybody = /\/api\/v1\/(?:auth\/me|artifacts\/[^/]+\/editor)$/;

const failed = (reason: "offline" | "signed-out" | "storage", unconfirmed?: boolean) => new RequestError({ ok: false, reason }, unconfirmed);
const ended = () => failed("signed-out");

async function stored<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch { throw failed("storage"); }
}

/** Some runtimes join several `Set-Cookie` lines into one. The server encodes the value, so it has no comma. */
function sessionCookie(response: Answer) {
  return /(?:^|,\s*)((?:__Host-)?reslope_session=[^;,\s]+)/.exec(response.headers.get("set-cookie") ?? "")?.[1];
}

type Stop = { signal: AbortSignal; reason: () => unknown };
/** The result of the work, unless a signal comes first. Not every runtime ends a request when told to. */
async function until<T>(work: () => Promise<T>, stops: Stop[]): Promise<T> {
  for (const { signal, reason } of stops) if (signal.aborted) throw reason();
  let release = () => {};
  const stopped = new Promise<never>((_, reject) => {
    const listeners = stops.map(({ signal, reason }) => ({ signal, listener: () => reject(reason()) }));
    for (const { signal, listener } of listeners) signal.addEventListener("abort", listener);
    release = () => { for (const { signal, listener } of listeners) signal.removeEventListener("abort", listener); };
  });
  try { return await Promise.race([work(), stopped]); } finally { release(); }
}

/** Every request of the app, each bound to one connection. Use one instance for each `signIn`. */
export function createRequests<A extends Answer>({ connections, signIn, network }: {
  connections: ReturnType<typeof createConnections>; signIn: Pick<SignIn, "openSession" | "signOut">; network: Network<A>;
}) {
  const { cookies } = network;
  const accounts = new Map<string, Account>();

  const blank = (baseUrl = "", subject = ""): Account => ({ baseUrl, subject, stop: new AbortController(), ready: false, opened: 0 });

  /** What is known about the session, only as long as the connection has the same server and person. */
  async function accountOf(id: string) {
    let connection;
    try { connection = await connections.get(id); } catch (error) {
      throw error instanceof ConnectionError ? failed("storage") : error;
    }
    const known = accounts.get(id);
    if (!connection || known?.stop.signal.aborted) throw ended();
    const { baseUrl, account: { subject = "" } } = connection;
    if (known?.baseUrl === baseUrl && known.subject === subject) return known;
    known?.stop.abort();
    const account = blank(baseUrl, subject);
    accounts.set(id, account);
    return account;
  }

  /** Makes sure that the session is good. Calls made meanwhile share one check, and `signOut` waits for it. */
  function check(id: string, account: Account) {
    const { baseUrl, subject, stop: { signal } } = account, stops = [{ signal, reason: ended }];
    async function run() {
      if (cookies && !account.ready) {
        const kept = await stored(() => cookies.read(id));
        if (kept?.baseUrl === baseUrl && kept.subject === subject) account.cookie = kept.cookie;
      }
      let fresh: string | undefined;
      const result = await signIn.openSession(id, async (url, init) => {
        if (!matches(baseUrl, url)) throw ended();
        if (!cookies) return until(() => network.send(id, url, init), stops);
        // A session opens with the token alone.
        const opens = init.method === "POST", headers = { ...init.headers as Record<string, string> };
        if (!opens && account.cookie) headers.cookie = account.cookie;
        const response = await until(() => network.send(id, url, { ...init, headers, credentials: "omit" }), stops);
        if (opens) fresh = sessionCookie(response);
        return response;
      });
      if (!result.ok) throw new RequestError(result);
      if (result.value.expiresAt !== undefined) {
        account.opened++;
        if (cookies) {
          if (!fresh) throw new Error("The network hides the session cookie");
          const cookie = account.cookie = fresh;
          await stored(() => cookies.write(id, { baseUrl, subject, cookie }));
        }
      }
      account.ready = true;
    }
    return account.checking ??= run().finally(() => { account.checking = undefined; });
  }

  async function request(id: string, input: RequestInfo | URL, init: RequestInit = {}): Promise<A> {
    if (typeof input !== "string" && !(input instanceof URL)) throw new TypeError("Pass an address and options, not a Request");
    const url = new URL(String(input)).href, method = (init.method ?? "GET").toUpperCase();
    const write = !["GET", "HEAD", "OPTIONS"].includes(method), withSession = init.credentials !== "omit";
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => { headers[name] = value; });
    for (const name of ["authorization", "cookie", "origin"]) if (name in headers) throw new TypeError(`Leave out the ${name} header`);

    const account = await accountOf(id), stop = account.stop.signal, caller = init.signal;
    if (!matches(account.baseUrl, url)) throw new Error("Request outside connection");
    if (write) headers.origin = new URL(account.baseUrl).origin;
    // Without `any`, as in some phone runtimes, sign-out drops the answer but cannot end the request itself.
    const signal = caller ? AbortSignal.any?.([stop, caller]) ?? caller : stop;
    let sent = false;
    const stops: Stop[] = [{ signal: stop, reason: () => failed("signed-out", write && sent) }];
    if (caller) stops.push({ signal: caller, reason: () => caller.reason ?? Object.assign(new Error("Aborted"), { name: "AbortError" }) });

    async function deliver() {
      const own: Record<string, string> = cookies && withSession && account.cookie ? { cookie: account.cookie } : {};
      const response = await until(async () => {
        sent = true;
        try {
          return await network.send(id, url, { ...init, method, signal, redirect: "error",
            headers: { ...headers, ...own }, credentials: withSession && !cookies ? "include" : "omit" });
        } catch { throw failed("offline", write); }
      }, stops);
      if (response.status === 429) {
        const retryAfter = Math.ceil(Number(response.headers.get("retry-after"))) || defaultWait;
        throw new RequestError({ ok: false, reason: "busy", retryAfter });
      }
      // Reslope explains its own errors in JSON. Anything else comes from a proxy in front of it.
      const down = response.status >= 500 && !response.headers.get("content-type")?.includes("json");
      if (response.redirected || down) throw failed("offline", write);
      return response;
    }

    // Without a session the server accepts some writes, such as a new artifact, from an anonymous visitor. So the check comes first,
    // and a write is sent once: a refusal does not prove that nothing was saved.
    if (withSession && (write || !account.ready || answersAnybody.test(new URL(url).pathname))) await until(() => check(id, account), stops);
    const before = account.opened, response = await deliver();
    if (!withSession || write || !maybeEnded.includes(response.status)) return response;
    await until(() => check(id, account), stops);
    return account.opened === before ? response : deliver();
  }

  return {
    /**
     * A `fetch` for this connection, for example for `createArtifactClient`. It takes full addresses on the connection's server and
     * works again after a new sign-in. `credentials: "omit"` sends a request without the session.
     */
    fetchFor: (id: string) => (input: RequestInfo | URL, init?: RequestInit) => request(id, input, init),

    /**
     * Ends the connection's requests and signs it out with `signIn.signOut`. Requests made meanwhile are refused. Also call it before
     * `connections.remove`.
     */
    async signOut(id: string): ReturnType<SignIn["signOut"]> {
      const account = accounts.get(id) ?? blank();
      accounts.set(id, account);
      account.stop.abort();
      try {
        await account.checking?.catch(() => {});
        const result = await signIn.signOut(id);
        try { await cookies?.remove(id); } catch { return { ok: false, reason: "storage" }; }
        return result;
      } finally { if (accounts.get(id) === account) accounts.delete(id); }
    },
  };
}

export type Requests = ReturnType<typeof createRequests>;
