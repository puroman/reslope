import { matches } from "./server";
import type { Failure, Send, SignIn } from "./sign-in";
import { ConnectionError, type Connection } from "./storage";
import { secondsToWait } from "./wait";

/** One session cookie, with the server and the person it is for. Keep it in the keychain or secure store. */
export interface SessionCookie { baseUrl: string; subject: string; cookie: string }

/** What the module reads of an answer. The caller gets the answer that the app's `fetch` gave. */
type Answer = Awaited<ReturnType<Send>> & { clone(): { text(): Promise<string> } };

export interface Network<A extends Answer> {
  /**
   * The app's `fetch` for this connection. It must obey `redirect: "error"` and `signal`: once it has ended, it stores no cookie.
   * With `credentials: "include"` it uses a cookie store that belongs to this connection alone.
   */
  send(id: string, url: string, init: RequestInit): Promise<A>;
  /** Only for a `send` without a cookie store. The module then adds the cookie itself, and `credentials` is always "omit". */
  cookies?: {
    read(id: string): Promise<SessionCookie | null>;
    write(id: string, cookie: SessionCookie): Promise<void>;
    remove(id: string): Promise<void>;
  };
}

export type RequestFailure = Failure | { ok: false } & (
  /** The caller's signal ended a write that was already sent. Before that, and for a read, the signal's own reason is thrown. */
  | { reason: "cancelled" }
  /** The server refused the request before it began, and a stream cannot be sent again. Make the request again. */
  | { reason: "session-ended" }
  /** A session was opened, but `send` shows no cookie that the server would accept. */
  | { reason: "no-cookie" }
);

/** Why there is no answer. An answer of the server, also a refusal, is returned as with any `fetch`. */
export class RequestError extends Error {
  readonly failure: RequestFailure;
  /** The server may have carried out this write. Look before you send it again. */
  readonly unconfirmed: boolean;
  constructor(failure: RequestFailure, unconfirmed = false) {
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
  /** For artifacts opened with a passcode, by cookie name. Only in memory: whoever holds one gets in, so it goes with the account. */
  proofs: Map<string, { cookie: string; until: number }>;
  /** The last answer named the account, so this server refuses a request whose session has ended. */
  guarded?: boolean;
  checking?: Promise<void>;
  leaving?: ReturnType<SignIn["signOut"]>;
}

/** Names the person a request is for. The server repeats it, or refuses the request. Servers up to 0.3.3 ignore it. */
const accountHeader = "reslope-account";

const failed = (reason: Exclude<RequestFailure["reason"], "busy">, unconfirmed?: boolean) => new RequestError({ ok: false, reason }, unconfirmed);
const ended = () => failed("signed-out");
async function stored<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch { throw failed("storage"); }
}

/** The server takes only this name. Some runtimes join several `Set-Cookie` lines into one. A value is encoded, so it has no comma. */
function setCookie(baseUrl: string, response: Answer, name: string) {
  const prefix = baseUrl.startsWith("https:") ? "__Host-" : "";
  const [, cookie, attributes] = new RegExp(`(?:^|,\\s*)(${prefix}${name}=[^;,\\s]+)([^,]*)`).exec(response.headers.get("set-cookie") ?? "") ?? [];
  return cookie ? { cookie, attributes } : undefined;
}

const longestProof = 12 * 60 * 60;

/** Keeps what the server gives for the right passcode, as long as the server says. */
function keepProof({ baseUrl, proofs }: Account, response: Answer) {
  const { cookie, attributes } = setCookie(baseUrl, response, "ah_main_[\\w-]+") ?? {};
  const seconds = Number(/;\s*max-age=(\d+)/i.exec(attributes ?? "")?.[1]);
  if (cookie && seconds) proofs.set(cookie.split("=")[0], { cookie, until: Date.now() + Math.min(seconds, longestProof) * 1000 });
}

/** The session and every proof that has not ended, as a browser sends them. */
function cookieHeader({ cookie, proofs }: Account) {
  for (const [name, { until }] of proofs) if (until <= Date.now()) proofs.delete(name);
  return [cookie, ...[...proofs.values()].map(proof => proof.cookie)].join("; ");
}

/** The server says so before anything has begun. */
async function sessionEnded(response: Answer) {
  if (response.status !== 401) return false;
  try { return JSON.parse(await response.clone().text())?.code === "session_ended"; } catch { return false; }
}

/** Some phone runtimes cannot combine signals. There the first one counts. */
const either = (first: AbortSignal, second?: AbortSignal | null) => second ? AbortSignal.any?.([first, second]) ?? first : first;

/** The result of the work, unless a signal comes first. Not every runtime ends a request when told to. */
async function until<T>(work: () => Promise<T>, signals: AbortSignal[], reason: () => unknown): Promise<T> {
  if (signals.some(signal => signal.aborted)) throw reason();
  let stop = () => {};
  const stopped = new Promise<never>((_, reject) => { stop = () => reject(reason()); });
  for (const signal of signals) signal.addEventListener("abort", stop);
  try { return await Promise.race([work(), stopped]); } finally { for (const signal of signals) signal.removeEventListener("abort", stop); }
}

/** Every request of the app, each bound to one connection. Use one instance for each `signIn`. */
export function createRequests<A extends Answer>({ connections, signIn, network }: {
  connections: { get(id: string): Promise<Pick<Connection, "baseUrl" | "account"> | null | undefined> }; signIn: Pick<SignIn, "openSession" | "signOut">; network: Network<A>;
}) {
  const { cookies } = network;
  const accounts = new Map<string, Account>();

  const blank = (baseUrl = "", subject = ""): Account => ({ baseUrl, subject, stop: new AbortController(), proofs: new Map() });

  /** What is known about the session, only as long as the connection has the same server and person. */
  async function accountOf(id: string) {
    const connection = await connections.get(id).catch(error => { throw error instanceof ConnectionError ? failed("storage") : error; });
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
    const { baseUrl, subject, stop: { signal } } = account;
    async function run() {
      const saved = cookies && !account.cookie ? await stored(() => cookies.read(id)) : null;
      const kept = saved?.baseUrl === baseUrl && saved.subject === subject ? saved.cookie : account.cookie;
      let cookie = kept;
      const result = await signIn.openSession(id, async (url, init) => {
        if (!matches(baseUrl, url)) throw ended();
        // Sign-out ends the request itself: a late answer could put a session into the cookie store after it was cleared.
        const request = { ...init, signal: either(signal, init.signal) }, opens = init.method === "POST";
        if (!cookies) return network.send(id, url, request);
        // A session opens with the token alone.
        const headers = { ...init.headers as Record<string, string>, ...(!opens && cookie && { cookie }) };
        const response = await network.send(id, url, { ...request, headers, credentials: "omit" });
        if (opens) cookie = setCookie(baseUrl, response, "reslope_session")?.cookie;
        return response;
      });
      if (!result.ok) throw new RequestError(result);
      // Somebody else has signed in to this connection meanwhile.
      if (result.value.accountId !== subject) throw ended();
      if (!cookies) return;
      if (!cookie) throw failed("no-cookie");
      const entry = { baseUrl, subject, cookie: account.cookie = cookie };
      if (cookie !== kept) await stored(() => cookies.write(id, entry));
    }
    return account.checking ??= run().finally(() => { account.checking = undefined; });
  }

  async function request(id: string, input: RequestInfo | URL, init: RequestInit = {}): Promise<A> {
    if (typeof input !== "string" && !(input instanceof URL)) throw new TypeError("Pass an address and options, not a Request");
    const url = new URL(String(input)).href, method = (init.method ?? "GET").toUpperCase();
    const write = !["GET", "HEAD", "OPTIONS"].includes(method), withSession = init.credentials !== "omit";
    const headers: Record<string, string> = Object.fromEntries(new Headers(init.headers).entries());
    for (const name of ["authorization", "cookie", "origin", accountHeader]) if (name in headers) throw new TypeError(`Leave out the ${name} header`);

    const account = await accountOf(id), stop = account.stop.signal, caller = init.signal;
    if (!matches(account.baseUrl, url)) throw new Error("Request outside connection");
    if (write) headers.origin = new URL(account.baseUrl).origin;
    if (withSession) headers[accountHeader] = account.subject;
    const unlocks = method === "POST" && /^\/api\/v1\/artifacts\/[^/?#]+\/main-sharing\/unlock(?:[?#]|$)/.test(url.slice(account.baseUrl.length));
    const signal = caller ? either(caller, stop) : stop, signals = caller ? [stop, caller] : [stop];
    let unconfirmed = false;
    const reason = () => stop.aborted ? failed("signed-out", unconfirmed) : unconfirmed ? failed("cancelled", true)
      : caller?.reason ?? Object.assign(new Error("Aborted"), { name: "AbortError" });

    async function deliver() {
      unconfirmed = write;
      let response: A | undefined;
      try {
        response = await network.send(id, url, { ...init, method, signal, redirect: "error",
          headers: { ...headers, ...(cookies && withSession && account.cookie && { cookie: cookieHeader(account) }) },
          credentials: withSession && !cookies ? "include" : "omit" });
      } catch { /* Reported below. */ }
      // After a failure the server may be another one, for example an older release.
      if (withSession) account.guarded = response?.headers.get(accountHeader) === account.subject;
      if (!response) throw failed("offline", write);
      // Reslope explains its own errors in JSON. Anything else comes from a proxy in front of it.
      const down = response.status >= 500 && !response.headers.get("content-type")?.includes("json");
      if (response.redirected || down) throw failed("offline", write);
      if (response.status === 429) throw new RequestError({ ok: false, reason: "busy", retryAfter: secondsToWait(response) }, write);
      if (cookies && withSession && unlocks && response.status === 200) keepProof(account, response);
      return { response, refused: withSession && await sessionEnded(response) };
    }

    for (let repeated = false; ; repeated = true) {
      // A server that did not repeat the name may serve an ended session as a visitor, so ask it who is signed in.
      if (withSession && (repeated || !account.guarded)) await until(() => check(id, account), signals, reason);
      const { response, refused } = await until(deliver, signals, reason);
      if (!refused || repeated) return response;
      unconfirmed = false;
      if (typeof (init.body as ReadableStream | null | undefined)?.getReader === "function") throw failed("session-ended");
    }
  }

  return {
    /**
     * A `fetch` for this connection, for example for `createArtifactClient`. It takes full addresses on the connection's server and
     * works again after a new sign-in. `credentials: "omit"` sends a request without the session.
     */
    fetchFor: (id: string) => (input: RequestInfo | URL, init?: RequestInit) => request(id, input, init),

    /**
     * Ends the connection's requests and signs it out with `signIn.signOut`. Requests made meanwhile are refused, and calls made
     * meanwhile share the result. Also call it before `connections.remove`.
     */
    signOut(id: string): ReturnType<SignIn["signOut"]> {
      const account = accounts.get(id) ?? blank();
      accounts.set(id, account);
      account.stop.abort();
      // `signIn.signOut` is called at once, so that a sign-in begun from now on comes after it and stays.
      return account.leaving ??= Promise.all([signIn.signOut(id), account.checking?.catch(() => {})]).then(async ([result]) => {
        try { await cookies?.remove(id); } catch { return { ok: false, reason: "storage" } as const; }
        return result;
      }).finally(() => accounts.delete(id));
    },
  };
}

export type Requests = ReturnType<typeof createRequests>;
