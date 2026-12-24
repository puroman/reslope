// A request may name the account it is for. It is then served for that account or not at all.
import { AsyncLocalStorage } from "node:async_hooks";
import type { RbacQuery } from "@/lib/rbac-store";
import { AuthError } from "@/lib/sign-in/errors";
import type { Session } from "@/lib/types";

interface Expected {
  readonly account: string;
  readonly request: Request;
  /** Throws once the session has ended. */
  readonly assertCurrent: (q: RbacQuery, session: Session) => Promise<void>;
  /** The latest session found to belong to the account. */
  session?: Session;
  /** Work that outlives the answer, such as an index, is no longer the request's own. */
  answered: boolean;
  refused: boolean;
  saved: boolean;
}
const expected = new AsyncLocalStorage<Expected>();
/** One check covers everything a transaction saves. */
interface Transaction { open: boolean; checked: boolean; saved: boolean }
const current = new AsyncLocalStorage<Transaction>();

/** Runs `serve` for this account only. `ended` promises that repeating the request is safe: nothing was published or changed, and no upload was thrown away. */
export async function serveAccount(
  account: string, request: Request, assertCurrent: Expected["assertCurrent"], serve: () => Promise<void>,
): Promise<"served" | "ended" | "unconfirmed"> {
  const state: Expected = { account, request, assertCurrent, answered: false, refused: false, saved: false };
  try { await expected.run(state, serve); } finally { state.answered = true; }
  // A read leaves at most a record of itself, and is safe to repeat.
  if (state.refused && (!state.saved || /^(?:GET|HEAD)$/.test(request.method))) return "ended";
  return state.session ? "served" : "unconfirmed";
}

function refuse(state: Expected): never {
  state.refused = true;
  throw new AuthError("The session of this account has ended");
}

/**
 * Every look at who is asking passes here. Requests of other people can run in the same context, for example in an event feed.
 * A handler's own copy of the request needs no look: each save checks the session, and so does the end of a read.
 */
export function confirmAccount(request: Request, session: Session | null): void {
  const state = expected.getStore();
  if (state?.request !== request) return;
  if (session?.userId !== state.account) refuse(state);
  state.session = session;
}

/** For the server's own work, and for work it does for several people at once. */
export const withoutExpectation = <T>(work: () => T): T => expected.exit(work);

// Leases, retry keys and stored objects are the server's notes. They have to be released after a refusal too.
const NOTES = /^\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:publish_operations|s3_\w+|upload_sessions\s+SET\s+package_lease)\b/i;
// An open upload is not published yet. It expires by itself, and sending its files again is safe. Once deleted, it cannot be committed again.
const UNFINISHED = /^\s*(?:INSERT\s+INTO|UPDATE)\s+upload_sessions\b/i;
const saves = (sql: string) => !/^\s*SELECT\b/i.test(sql) && /\b(?:INSERT|UPDATE|DELETE)\b/i.test(sql) && !NOTES.test(sql);

function guarding() {
  const state = expected.getStore();
  return state?.session && !state.answered ? state : undefined;
}

async function assertLive(state: Expected, q: RbacQuery) {
  if (state.refused) refuse(state);
  await state.assertCurrent(q, state.session!).catch(error => { throw error instanceof AuthError ? refuse(state) : error; });
}

async function admit(state: Expected, transaction: Transaction, q: RbacQuery, sql: string) {
  if (!saves(sql)) return;
  if (!transaction.checked) await assertLive(state, q);
  transaction.checked = true;
  transaction.saved ||= !UNFINISHED.test(sql);
}

/** For shared data, where one commit holds the writes of several people: adds the check of this request to its own `authorize`. */
export function guardShared<A extends unknown[]>(authorize?: (q: RbacQuery, ...args: A) => Promise<void>) {
  const state = guarding();
  return state ? async (q: RbacQuery, ...args: A) => {
    await authorize?.(q, ...args);
    await assertLive(state, q);
    state.saved = true;
  } : authorize;
}

/** Checks the session in the transaction itself, before the first thing it saves. */
export async function guardTransaction<T, R>(begin: (work: (q: RbacQuery) => Promise<T>) => Promise<R>, work: (q: RbacQuery) => Promise<T>): Promise<R> {
  const state = guarding();
  if (!state) return begin(work);
  const transaction: Transaction = { open: true, checked: false, saved: false };
  const result = await begin(q => current.run(transaction, () => work(async (...query) => {
    await admit(state, transaction, q, query[0]);
    return q(...query);
  }))).finally(() => { transaction.open = false; });
  state.saved ||= transaction.saved;
  return result;
}

/** A single statement that saves something gets a transaction, which checks the session first. */
export async function guardQuery(run: RbacQuery, begin: (work: (q: RbacQuery) => ReturnType<RbacQuery>) => ReturnType<RbacQuery>, query: Parameters<RbacQuery>) {
  const state = guarding(), transaction = current.getStore();
  if (!state || !saves(query[0])) return run(...query);
  if (!transaction?.open) return guardTransaction(begin, q => q(...query));
  await admit(state, transaction, run, query[0]);
  return run(...query);
}
