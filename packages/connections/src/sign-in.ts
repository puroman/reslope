import type { createConnections } from "./index";
import { cleanName } from "./names";
import { matches, server } from "./server";
import { ConnectionError, type Account, type Connection, type Tokens } from "./storage";
import { secondsToWait } from "./wait";

/**
 * The app's `fetch`, or a function that does the same. It must obey `redirect: "error"` and must not add `Origin`: the
 * server refuses a session to a request that has one.
 */
export type Send = (url: string, init: RequestInit) => Promise<{
  status: number;
  redirected: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface Platform {
  /** For tokens. Keeps and sends no cookies. */
  send: Send;
  randomBytes(length: number): Uint8Array;
  sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
}

/** What went wrong, as facts for a screen. Never text from the server. */
export type Failure = { ok: false } & (
  /** No answer, a server error with its `status`, a timeout, or a proxy without its server. Nothing was lost: try again. */
  | { reason: "offline"; status?: number }
  /** Too many requests. Wait this many seconds. */
  | { reason: "busy"; retryAfter: number }
  /** There is no valid sign-in for this connection: sign in again. With `ended` the server itself has refused to renew it, so it is over for good. */
  | { reason: "signed-out"; ended?: true }
  /** The person pressed Cancel on the approval page. */
  | { reason: "declined" }
  /** Somebody else signed in than the connection is for. Their new tokens were revoked. */
  | { reason: "wrong-account"; account?: Account }
  /** With `onlyNew`: this person is signed in here already. That connection stays as it is, and the new tokens were revoked. */
  | { reason: "already-signed-in"; connection?: Connection }
  /** Not the return this attempt waits for. Ignore it and keep listening. */
  | { reason: "invalid-return" }
  /** The code was not exchanged in time: start again. */
  | { reason: "expired" }
  /** The server cannot open app sessions (before 0.3.1). */
  | { reason: "too-old"; release?: string }
  /** The store or the secret store failed. */
  | { reason: "storage" }
);
export type Reason = Failure["reason"];
/** Every call that can fail for a reason a screen has to explain answers this. Only programming errors throw. */
export type Outcome<T> = { ok: true; value: T } | Failure;

export interface Start {
  baseUrl: string;
  allowInsecureHttp?: boolean;
  /** Where the browser returns to, exactly as the app listens for it. */
  redirectUri: string;
  /** Sign in again to this connection. */
  connectionId?: string;
  /** The name of a new connection, for example the server's. It is cleaned like the names of people. A connection that is there already keeps its own. */
  label?: string;
  /** Let the person choose another account than the one the browser uses. */
  chooseAccount?: boolean;
  /** Refuse a person who is signed in here already, instead of renewing their connection. */
  onlyNew?: boolean;
  /** Check a device-local account binding before saving tokens or changing an existing connection. */
  acceptAccount?: (account: Account) => boolean;
}

export interface Attempt {
  /** Open it in the system browser, as often as needed. */
  address: string;
  /** Takes the full address that came back. `added` is false if a connection was renewed. */
  finish(returned: string): Promise<Outcome<{ connection: Connection; added: boolean }>>;
  /** Refuses every later return. */
  cancel(): void;
}

/** `expiresAt` is there only if a session was opened and the server says when it ends. */
export interface AppSession { accountId: string; expiresAt?: number }

interface Answer { status: number; body: any; retryAfter: number }

const clientId = "reslope-app";
const timeLimit = 15_000;
const week = 7 * 86_400_000;

const done = <T>(value: T): Outcome<T> => ({ ok: true, value });
const failed = (reason: Exclude<Reason, "busy">): Failure => ({ ok: false, reason });

function base64url(bytes: Uint8Array) {
  const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let text = "", bits = 0, held = 0;
  for (const byte of bytes) {
    held = (held << 8 | byte) & 0xffff;
    for (bits += 8; bits >= 6;) text += digits[held >> (bits -= 6) & 63];
  }
  return bits ? text + digits[held << (6 - bits) & 63] : text;
}

/** One request to the connection's own server. Null without an answer, also if it leads elsewhere or takes too long. */
async function ask(send: Send, baseUrl: string, path: string, init: RequestInit): Promise<Answer | null> {
  const url = baseUrl + path;
  if (!matches(baseUrl, url)) throw new Error("Request outside connection");
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function answer() {
    const response = await send(url, { ...init, redirect: "error", signal: stop.signal });
    // Not every runtime obeys `redirect`.
    if (response.redirected) return null;
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { /* Not from Reslope, or empty. */ }
    return { status: response.status, body, retryAfter: secondsToWait(response) };
  }
  try {
    return await Promise.race([answer(), new Promise<null>(resolve => {
      timer = setTimeout(() => { resolve(null); stop.abort(); }, timeLimit);
    })]);
  } catch { return null; } finally { clearTimeout(timer); }
}

/** Who is signed in according to `/api/v1/auth/me`: nobody is null, and an answer that does not say is undefined. */
function personIn(answer: Answer | null): Account & { subject: string } | null | undefined {
  const user = answer?.status === 200 ? answer.body?.user : undefined;
  if (user === null) return null;
  if (typeof user?.id !== "string" || !user.id) return undefined;
  const text = (value: unknown) => typeof value === "string" ? value : undefined;
  return { subject: user.id, email: text(user.email), displayName: text(user.displayName) };
}

/** What the app stores and shows. Compare people by what the server sent. 254 is the longest address there is. */
const readable = ({ subject, email = "", displayName = "" }: Account): Account =>
  ({ subject, email: cleanName(email, 254) || undefined, displayName: cleanName(displayName) || undefined });

/** Turns failures of the two stores into outcomes. Any other error is a mistake in a program. */
async function outcome<T>(work: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
  try { return await work(); } catch (error) {
    if (!(error instanceof ConnectionError)) throw error;
    if (error.code === "cancelled") return failed("invalid-return");
    return failed(error.code === "unknown" || error.code === "no-tokens" ? "signed-out" : "storage");
  }
}

/** Use one instance for each `connections`. A second one could renew the same tokens, which ends the sign-in. */
export function createSignIn({ connections, platform }: { connections: ReturnType<typeof createConnections>; platform: Platform }) {
  const queues = new Map<string, Promise<unknown>>();
  const opening = new Map<string, Promise<Outcome<AppSession>>>();

  /** One at a time for each connection, so that nothing acts on tokens that are being replaced. */
  function inTurn<T>(id: string, work: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
    const result = (queues.get(id) ?? Promise.resolve()).then(() => outcome(work));
    const settled = result.catch(() => {}).then(() => { if (queues.get(id) === settled) queues.delete(id); });
    queues.set(id, settled);
    return result;
  }

  const post = (baseUrl: string, path: string, fields: Record<string, string>) => ask(platform.send, baseUrl, path, {
    method: "POST", credentials: "omit", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, ...fields }).toString(),
  });

  const instanceOf = (baseUrl: string) => ask(platform.send, baseUrl, "/api/v1/instance", { credentials: "omit" });

  function tooOld(instance: Answer | null): Failure {
    const release = instance?.body?.release;
    return { ok: false, reason: "too-old", ...(/^\d+\.\d+\.\d+[\w.+-]{0,40}$/.test(release) && { release }) };
  }

  async function refusal(baseUrl: string, answer: Answer | null): Promise<Failure> {
    if (answer?.status === 429) return { ok: false, reason: "busy", retryAfter: answer.retryAfter };
    if (answer && answer.status >= 500) return { ok: false, reason: "offline", status: answer.status };
    if (answer?.status !== 404) return failed("offline");
    // A proxy says the same while the server behind it is away. Only the server itself can say that it lacks something.
    const instance = await instanceOf(baseUrl), { displayName, signInEnabled, apiVersions, features } = instance?.body ?? {};
    const lists = (list: unknown, name: string) => Array.isArray(list) && list.includes(name);
    const valid = instance?.status === 200 && typeof displayName === "string" && typeof signInEnabled === "boolean";
    return valid && !(lists(apiVersions, "1") && lists(features, "app-session")) ? tooOld(instance) : failed("offline");
  }

  /** `refused` is what the server's `invalid_grant` means for this request. */
  async function exchange(baseUrl: string, fields: Record<string, string>, refused: "expired" | "signed-out"): Promise<Outcome<Tokens>> {
    const answer = await post(baseUrl, "/oauth/token", fields);
    const { access_token: accessToken, refresh_token: refreshToken, expires_in: seconds, error } = answer?.body ?? {};
    const filled = (value: unknown) => typeof value === "string" && value !== "";
    if (answer?.status === 200 && filled(accessToken) && filled(refreshToken) && Number.isFinite(seconds) && seconds > 0) {
      return done({ accessToken, refreshToken, expiresAt: Date.now() + seconds * 1000 });
    }
    if (answer?.status === 400 && error === "invalid_grant") return refused === "expired" ? failed(refused) : { ok: false, reason: refused, ended: true };
    // A server from before 0.3.1 does not know the app.
    if (answer?.status === 401 && error === "invalid_client") return tooOld(await instanceOf(baseUrl));
    return refusal(baseUrl, answer);
  }

  /** Ends the approval these tokens came from, and its session. */
  const revoke = (baseUrl: string, { refreshToken, accessToken }: Tokens) =>
    post(baseUrl, "/oauth/revoke", { token: refreshToken ?? accessToken });

  /** For tokens that nobody keeps. After two tries the approval stays on the server until it runs out. */
  async function discard(baseUrl: string, tokens: Tokens) {
    if ((await revoke(baseUrl, tokens))?.status !== 200) await revoke(baseUrl, tokens);
  }

  /** The answer to a renewal can get lost. On a server up to 0.3.9 that ends the sign-in, so this runs only when it must. */
  async function renew({ id, baseUrl }: Connection): Promise<Outcome<Tokens>> {
    let renewed: Tokens | undefined;
    try {
      await connections.refresh(id, async ({ refreshToken }) => {
        // Without `scope`: a different one would end the session or the whole connection.
        const result = refreshToken
          ? await exchange(baseUrl, { grant_type: "refresh_token", refresh_token: refreshToken }, "signed-out") : failed("signed-out");
        if (!result.ok) throw new ConnectionError("refresh", "Token refresh failed", result);
        return renewed = result.value;
      });
    } catch (error) {
      if (!(error instanceof ConnectionError)) throw error;
      if (error.code === "refresh") return (error.detail as Failure | undefined) ?? failed("offline");
      if (error.code !== "changed" && error.code !== "unknown") throw error;
      // Nobody holds the new tokens now, so nobody could end them later.
      if (renewed) await discard(baseUrl, renewed);
    }
    const tokens = await connections.readTokens(id);
    return tokens ? done(tokens) : failed("signed-out");
  }

  /** The connection with its tokens and person, or null if nobody is signed in to it. */
  async function signedIn(id: string) {
    const connection = await connections.get(id), subject = connection?.account.subject;
    const tokens = connection && await connections.readTokens(id);
    return connection && subject && tokens ? { connection, subject, tokens } : null;
  }

  async function start({ baseUrl: address, allowInsecureHttp, redirectUri, connectionId, label, chooseAccount, onlyNew, acceptAccount }: Start): Promise<Attempt> {
    const { baseUrl, origin } = server(address, allowInsecureHttp);
    const verifier = base64url(platform.randomBytes(32)), state = base64url(platform.randomBytes(32));
    const challenge = base64url(await platform.sha256(Uint8Array.from(verifier, letter => letter.charCodeAt(0))));
    const approval = baseUrl + "/oauth/authorize?" + new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, response_type: "code", resource: baseUrl + "/api",
      scope: "openid email artifacts:read artifacts:write session", state,
      code_challenge: challenge, code_challenge_method: "S256",
    });
    // Gone after success and after `cancel`.
    let proof: { state: string; verifier: string } | null = { state, verifier };

    async function whose(tokens: Tokens): Promise<Outcome<Account>> {
      const answer = await ask(platform.send, baseUrl, "/api/v1/auth/me",
        { credentials: "omit", headers: { authorization: "Bearer " + tokens.accessToken } });
      const account = personIn(answer);
      return account ? done(account) : refusal(baseUrl, answer);
    }

    function unlessCancelled() {
      if (!proof) throw new ConnectionError("cancelled", "Sign-in cancelled");
    }

    /** One at a time, so that two sign-ins of the same person never add two connections. */
    const keep = (account: Account, tokens: Tokens) => inTurn<{ connection: Connection; added: boolean }>("", async () => {
      const rows = (await connections.list()).filter(row => row.baseUrl === baseUrl);
      const wanted = rows.find(row => row.id === connectionId);
      if (connectionId !== undefined && !wanted) return failed("signed-out");
      const { subject, email } = wanted?.account ?? {};
      if ((subject ? subject !== account.subject : email && email !== account.email) || (acceptAccount && !acceptAccount(account))) {
        return { ok: false, reason: "wrong-account", account: readable(account) };
      }
      // A connection without a person takes the first one who signs in, unless that person has one already.
      const known = subject ? wanted : rows.find(row => row.account.subject === account.subject) ?? wanted;
      if (!known) {
        return done({ connection: await connections.add({ baseUrl, allowInsecureHttp, account: readable(account), label: cleanName(label ?? "") || undefined }, tokens, unlessCancelled), added: true });
      }
      return inTurn(known.id, async () => {
        const previous = await connections.readTokens(known.id);
        if (previous) {
          unlessCancelled();
          if (onlyNew) return { ok: false, reason: "already-signed-in", connection: known };
          // Without its tokens nobody here could end the earlier approval and its session any more.
          const answer = await revoke(baseUrl, previous);
          if (answer?.status !== 200) return refusal(baseUrl, answer);
        }
        // Once the earlier approval has ended, it is too late to cancel.
        const connection = await connections.replaceTokens(known.id, tokens, readable(account), previous ? undefined : unlessCancelled);
        return done({ connection, added: false });
      });
    });

    async function finish(returned: string): Promise<Outcome<{ connection: Connection; added: boolean }>> {
      const start = returned.indexOf("?"), fields = new URLSearchParams(returned.slice(start + 1));
      const field = (name: string) => fields.getAll(name).length === 1 ? fields.get(name) : null;
      const code = field("code"), error = field("error");
      if (!proof || returned.slice(0, start) !== redirectUri || returned.includes("#") || field("state") !== proof.state || field("iss") !== baseUrl || !(code || error)) {
        return failed("invalid-return");
      }
      if (error === "access_denied") return failed("declined");
      // The server does not accept what every server since 0.3.1 accepts.
      if (error || !code) return tooOld(await instanceOf(baseUrl));
      const issued = await exchange(baseUrl,
        { grant_type: "authorization_code", redirect_uri: redirectUri, code, code_verifier: proof.verifier }, "expired");
      if (!issued.ok) return issued;
      let kept = false;
      try {
        const account = await whose(issued.value);
        const result = account.ok ? await keep(account.value, issued.value) : account;
        kept = result.ok;
        if (kept) proof = null;
        return result;
      } finally {
        if (!kept) await discard(baseUrl, issued.value);
      }
    }

    // A browser can deliver one return twice. Sent at the same time, the second would end the new connection.
    let last: Promise<unknown> = Promise.resolve();
    return {
      address: chooseAccount
        ? baseUrl + "/api/auth/login?" + new URLSearchParams({ switch_account: "1", return_to: approval.slice(origin.length) }) : approval,
      finish(returned) {
        const result = last.then(() => finish(returned));
        last = result.catch(() => {});
        return result;
      },
      cancel() { proof = null; },
    };
  }

  const openOnce = (id: string, accountFetch: Send) => inTurn<AppSession>(id, async () => {
    const found = await signedIn(id);
    if (!found) return failed("signed-out");
    const { connection, subject } = found, { baseUrl } = connection;
    const now = await ask(accountFetch, baseUrl, "/api/v1/auth/me", { credentials: "include" }), person = personIn(now);
    if (person === undefined) return refusal(baseUrl, now);
    // A new session would end the one that a window still uses.
    if (person?.subject === subject) return done({ accountId: subject });

    let { tokens } = found, renewed = false;
    const ended = () => tokens.expiresAt !== undefined && Date.now() >= tokens.expiresAt;
    for (let refused = ended(); ; refused = true) {
      if (refused) {
        if (renewed) return failed("signed-out");
        const next = await renew(connection);
        if (!next.ok) return next;
        tokens = next.value;
        renewed = true;
      }
      const answer = await ask(accountFetch, baseUrl, "/api/v1/auth/app-session",
        { method: "POST", credentials: "include", headers: { authorization: "Bearer " + tokens.accessToken } });
      if (answer?.status === 401) continue;
      // Approved without a session. Anything else with a 403 is from something in between, such as a firewall.
      if (answer?.status === 403 && answer.body?.code === "insufficient_scope") return failed("signed-out");
      const accountId = answer?.body?.account?.id;
      if (answer?.status !== 200 || typeof accountId !== "string" || !accountId) return refusal(baseUrl, answer);
      const { expiresAt } = answer.body;
      if (accountId === subject) return done({ accountId, ...(Number.isFinite(expiresAt) && { expiresAt }) });
      // The cookie of somebody else is in this account's store now. Without its session it is worth nothing.
      await discard(baseUrl, tokens);
      return failed("wrong-account");
    }
  });

  return {
    /** Nothing is stored until `finish`. Throws for an address that no server can have. */
    start,

    /**
     * Makes sure the person is signed in where `accountFetch` keeps its cookies. Safe at any time: a session that is
     * still good stays. Calls made meanwhile share the result.
     */
    openSession(id: string, accountFetch: Send): Promise<Outcome<AppSession>> {
      const running = opening.get(id) ?? openOnce(id, accountFetch).finally(() => opening.delete(id));
      opening.set(id, running);
      return running;
    },

    /** Call it at start and once a day. It renews the tokens about once a week. */
    keepAlive: (id: string) => inTurn<void>(id, async () => {
      const found = await signedIn(id);
      if (!found) return failed("signed-out");
      const { expiresAt } = found.tokens;
      // The access token ends an hour after a renewal.
      if (expiresAt !== undefined && Date.now() < expiresAt + week) return done(undefined);
      const renewed = await renew(found.connection);
      if (!renewed.ok) return renewed;
      // Until the new tokens are used once, the server would accept the old one again.
      const used = await ask(platform.send, found.connection.baseUrl, "/api/v1/auth/me",
        { credentials: "omit", headers: { authorization: "Bearer " + renewed.value.accessToken } });
      // Makes them due at once, so that the next call renews and tries again.
      if (used?.status !== 200) await connections.refresh(id, async tokens => ({ ...tokens, expiresAt: Date.now() - week }));
      return done(undefined);
    }),

    /**
     * Deletes the tokens here even if the server cannot be reached, and says so. The connection stays in the list.
     * Clear the account's cookie store afterwards, before the next `openSession`: the server may still know its session.
     */
    signOut: (id: string) => inTurn<{ endedOnServer: boolean }>(id, async () => {
      const connection = await connections.get(id), tokens = connection && await connections.readTokens(id);
      if (!connection || !tokens) return done({ endedOnServer: false });
      const endedOnServer = (await revoke(connection.baseUrl, tokens))?.status === 200;
      await connections.removeTokens(id);
      return done({ endedOnServer });
    }),
  };
}

export type SignIn = ReturnType<typeof createSignIn>;
