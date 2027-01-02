import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { join } from "node:path";
import { beforeEach, vi } from "vitest";
import { createConnections, memoryStores } from "@reslope/connections";
import { createSignIn, type Attempt, type Send, type Start } from "@reslope/connections/sign-in";
import { routes } from "../../apps/api/src/http/listener";
import { asPage } from "./csrf";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { mintSession } from "@/lib/session";
import { separateAccounts } from "./agent-account";
import { apps, callback, moveTo } from "./oauth-app";

/** What happens to a request instead of its usual way: an answer of its own, no delivery, an answer that gets lost or came from elsewhere. */
type Fault = Response | "undelivered" | "lost" | "silent" | "redirected" | undefined | void;
export interface Sent { server: string; owner: string; method: string; path: string; headers: Headers; body: string; redirect?: string; status?: number }
export type Person = Awaited<ReturnType<ReturnType<typeof installServer>["person"]>>;

let current: string | undefined;
let busy: Promise<unknown> = Promise.resolve();
const network = new Map<string, ReturnType<typeof installServer>>();
export const sent: Sent[] = [];
/** Every token and cookie that a server gave out, with the server and the person it is for. */
export const secrets = new Map<string, { server: string; person: string }>();

export function appServers() {
  separateAccounts();
  apps();
  beforeEach(() => {
    current = undefined;
    network.clear();
    sent.length = 0;
    secrets.clear();
  });
}

/** The server's real handlers with a database and an address of their own. Its settings are global, so one server works at a time. */
export function installServer(baseUrl: string) {
  const { origin, pathname } = new URL(baseUrl), mount = pathname.replace(/\/$/, "");
  const app = routes(mount, new AbortController().signal);
  const data = join(process.env.RESLOPE_DATA_DIR!, randomUUID());

  function inside<T>(work: () => Promise<T>): Promise<T> {
    const result = busy.then(async () => {
      if (current !== baseUrl) {
        await closeDbForTests();
        vi.stubEnv("RESLOPE_DATA_DIR", data);
        moveTo(baseUrl);
        current = baseUrl;
      }
      return work();
    });
    busy = result.catch(() => {});
    return result;
  }

  const server = {
    baseUrl, origin, mount, inside,
    /** Up to 0.3.3 a server did not know the header `Reslope-Account`. */
    older: false,
    fault: undefined as ((request: Sent) => Fault | Promise<Fault>) | undefined,
    /** A page of the server. */
    page: asPage(request => inside(async () => app.fetch(request)), mount),
    /** An app that knows nothing of the pages' token. */
    handle: (request: Request) => inside(async () => app.fetch(request)),
    person: (name: string) => inside(async () => {
      const email = name.toLowerCase() + "@example.org";
      const { id } = await upsertUser({ authProvider: "test", providerSubject: randomUUID(), email, emailVerified: true, displayName: name });
      const { session, cookie } = await mintSession(new Request(baseUrl), id);
      return { id, email, name, server, session, headers: { origin, cookie: cookie.split(";")[0] } };
    }),
  };
  network.set(baseUrl, server);
  return server;
}

/** A network stack that records what it sends and ends with its signal, unless it is "silent". With a jar, it keeps the session as a browser does. */
export function stack(owner: string, jar?: Map<string, string>): Send {
  const run = async (url: string, init: RequestInit, deaf: () => void): ReturnType<Send> => {
    const { origin, pathname } = new URL(url);
    const server = [...network.values()].find(item => item.origin === origin && pathname.startsWith(item.mount + "/"));
    const headers = new Headers(init.headers);
    const cookie = init.credentials === "include" && jar?.get(origin);
    if (cookie) headers.set("cookie", cookie);
    const entry: Sent = { server: server?.baseUrl ?? origin, owner, method: init.method ?? "GET",
      path: pathname.slice(server?.mount.length ?? 0), headers, body: String(init.body ?? ""), redirect: init.redirect };
    sent.push(entry);
    const fault = await server?.fault?.(entry);
    if (!server || fault === "undelivered") throw new TypeError("Failed to fetch");
    if (fault === "silent") {
      deaf();
      return new Promise(() => {});
    }
    const seen = new Headers(headers);
    if (server.older) seen.delete(ACCOUNT_HEADER);
    const reply = fault instanceof Response ? fault : await server.handle(new Request(url, { method: init.method, headers: seen, body: init.body, duplex: "half" } as RequestInit));
    entry.status = reply.status;
    await remember(server.baseUrl, entry, reply.clone());
    // The server did its part, but a request that was ended stores nothing.
    init.signal?.throwIfAborted();
    if (fault === "lost") throw new TypeError("Connection reset");
    if (reply.status >= 300 && reply.status < 400 && init.redirect === "error") throw new TypeError("Redirect refused");
    for (const line of reply.headers.getSetCookie()) if (init.credentials === "include" && line.includes("reslope_session=")) jar?.set(origin, line.split(";")[0]);
    // As from a runtime that followed a redirect although it was told not to.
    return fault === "redirected" ? { status: reply.status, headers: reply.headers, text: () => reply.text(), redirected: true } : reply;
  };
  return (url, init) => new Promise((resolve, reject) => {
    const { signal } = init, end = () => reject(signal!.reason);
    if (signal?.aborted) return end();
    signal?.addEventListener("abort", end);
    run(url, init, () => signal?.removeEventListener("abort", end)).then(resolve, reject);
  });
}

/** Links each new secret to a person: a code to the one who approved, the rest to the secret it was exchanged for. */
async function remember(server: string, { path, headers, body }: Sent, reply: Response) {
  if (reply.status !== 200) return;
  const used = (secret?: string | null) => secrets.get(secret ?? "")?.person;
  if (path === "/oauth/token") {
    const form = new URLSearchParams(body), person = used(form.get("code") ?? form.get("refresh_token"));
    const { access_token, refresh_token } = await reply.json();
    for (const secret of [access_token, refresh_token]) if (person) secrets.set(secret, { server, person });
  }
  const person = used(headers.get("authorization")?.slice(7));
  for (const line of reply.headers.getSetCookie()) if (person) secrets.set(line.split(";")[0].split("=")[1], { server, person });
}

export const platform = {
  send: stack("app"),
  randomBytes: (length: number) => new Uint8Array(randomBytes(length)),
  sha256: async (bytes: Uint8Array<ArrayBuffer>) => new Uint8Array(await webcrypto.subtle.digest("SHA-256", bytes)),
};

/** The person's own browser: opens the address, signs in as this person and answers the approval page. */
export async function browse(person: Person, attempt: Attempt, decision: "allow" | "deny" = "allow") {
  const address = new URL(attempt.address), afterLogin = address.searchParams.get("return_to");
  const params = (afterLogin ? new URL(afterLogin, address) : address).searchParams;
  const returned = await person.server.inside(() => callback(person, params, decision));
  const code = returned.searchParams.get("code");
  if (code) secrets.set(code, { server: person.server.baseUrl, person: person.id });
  return returned.href;
}

/** An app with nothing stored yet, and one cookie store for each connection. */
export function installApp() {
  const stores = memoryStores();
  const connections = createConnections(stores), signIn = createSignIn({ connections, platform });
  const jars = new Map<string, Map<string, string>>();
  const accountFetch = (id: string) => {
    if (!jars.has(id)) jars.set(id, new Map());
    return stack(id, jars.get(id));
  };
  const start = (baseUrl: string, more: Partial<Start> = {}) =>
    signIn.start({ baseUrl, redirectUri: "http://127.0.0.1:4777/signed-in", ...more });
  return {
    ...signIn, stores, connections, jars, accountFetch, start,
    open: (id: string) => signIn.openSession(id, accountFetch(id)),
    async connect(person: Person, more: Partial<Start> = {}) {
      const attempt = await start(person.server.baseUrl, more);
      const result = await attempt.finish(await browse(person, attempt));
      if (!result.ok) throw new Error("Sign-in failed: " + result.reason);
      return result.value.connection;
    },
    /** Whose session the window of this connection has, asked in the way a page does. */
    async windowOf(person: Person, id: string) {
      const cookie = jars.get(id)?.get(person.server.origin) ?? "";
      const reply = await person.server.handle(new Request(person.server.baseUrl + "/api/v1/auth/me", { headers: { cookie } }));
      return (await reply.json()).user?.id ?? null;
    },
  };
}
