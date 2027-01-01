import type { InstanceLook } from "@reslope/client";
import type { Account, Connection } from "@reslope/connections";
import type { AppSession, Attempt, Failure, Outcome, Reason, SignIn } from "@reslope/connections/sign-in";

/** The server to sign in to. With a connection, `expected` is the person who has to sign in to it again. `another` is for a person who is not signed in there yet. */
export interface Target {
  baseUrl: string;
  allowInsecureHttp: boolean;
  name: string;
  address: string;
  connectionId?: string;
  expected?: string;
  another?: boolean;
  acceptAccount?: (account: Account) => boolean;
}

/** Where a sign-in is, or how it ended. `finishing` is after the browser came back, `timed-out` when it did not in time, `off` a server without any sign-in, `too-new` one that needs a newer app, and `unsaved` that the list of servers could not be written. */
export type Step = "starting" | "waiting" | "finishing" | "timed-out" | "done" | "off" | "too-new" | "unsaved" | Exclude<Reason, "invalid-return" | "signed-out">;

/** What the screen may know. The address that the browser opens is not part of it. */
export interface SigningIn {
  look?: InstanceLook;
  step: Step;
  name: string;
  address: string;
  expected?: string;
  /** The server is not in the list yet. */
  isNew: boolean;
  /** The person adds one more account to a server. */
  another?: boolean;
  /** With `already-signed-in`: the account that is there, and whether its own sign-in has ended meanwhile. */
  there?: { id: string; ended: boolean };
  /** Who signed in. */
  account?: string;
  release?: string;
  /** With `offline`: the error that the server answered with, if it did. */
  status?: number;
}

export interface Host {
  /** What the app calls a person. */
  nameOf(account?: Account): string | undefined;
  signIn: Pick<SignIn, "start">;
  /** Whether this computer can keep a sign-in without storing it as plain text. */
  canKeep(): boolean;
  /** How many changes of the list of servers could not be written so far. */
  unsaved(): number;
  /** What the server can do. Fails if it gives no answer, or an error with its `status`. */
  ask(target: Target): Promise<{ can: "ready" | "off" | "too-old" | "too-new" | "busy"; release?: string; look?: InstanceLook }>;
  /** Waits for the browser at an address of this computer. `arrive` says whether the return was the right one. */
  listen(arrive: (returned: string) => Promise<boolean>): Promise<{ address: string; close(): void }>;
  openBrowser(address: string): void;
  changed(): void;
  /** The end of a sign-in, from the return of the browser on. The app does not quit in the middle, and the next sign-in to this server waits for it. */
  hold(target: Target, work: Promise<unknown>): void;
  /** Runs once the tokens are stored, and opens the person's session. */
  open(connection: Connection, target: Target, added: boolean): Promise<Outcome<AppSession>>;
  /** Shows the server. Never runs for a sign-in that was cancelled. */
  show(connection: Connection, look?: InstanceLook): Promise<unknown>;
  /** Whether the person of a connection has to sign in to it again. */
  hasEnded(connection: Connection): Promise<boolean>;
  /** Ends a sign-in whose tokens are stored. A server that it added goes too. */
  undo(id: string, added: boolean): Promise<unknown>;
}

const timeLimit = 10 * 60_000;

/** What the screen says about a failure. */
function ended(failure: Failure, nameOf: Host["nameOf"], unsaved: boolean): Partial<SigningIn> {
  const { reason } = failure;
  // The connection was removed while the browser was open, or the server took the sign-in back.
  const step = reason === "signed-out" || reason === "invalid-return" ? "expired" : reason === "storage" && unsaved ? "unsaved" : reason;
  return { step, ...("account" in failure && { account: nameOf(failure.account) }), ...("release" in failure && { release: failure.release }), ...("status" in failure && { status: failure.status }) };
}

/** The secret that comes back with the browser. While the person chooses an account, it is in the address that follows. */
function stateIn(address: string) {
  const next = new URL(address).searchParams.get("return_to");
  return (next ? URL.parse(next, address) : new URL(address))?.searchParams.get("state");
}

/** Takes a person through the browser and back, for one server at a time. */
export function createSignInFlow(host: Host) {
  interface Run { target: Target; state: SigningIn; browser?: string; close(): void }
  let now: Run | null = null;

  function stop() {
    now?.close();
    now = null;
  }

  async function begin(target: Target, chooseAccount = !!target.another) {
    stop();
    const { baseUrl, allowInsecureHttp, connectionId, name, address, expected, another } = target;
    const mine: Run = now = { target, state: { step: "starting", name, address, expected, isNew: !connectionId, another }, close() {} };
    function set(more: Partial<SigningIn>) {
      if (now !== mine) return;
      mine.state = { ...mine.state, ...more };
      host.changed();
    }
    const before = host.unsaved(), failed = (failure: Failure) => ended(failure, host.nameOf, host.unsaved() > before);
    host.changed();
    if (!host.canKeep()) return set({ step: "storage" });
    const server = await host.ask(target).catch(({ status = 0 }: { status?: number }) => ({ can: "offline" as const, release: undefined, ...(status >= 500 && { status }) }));
    if (server.can !== "ready") {
      const { can: step, ...more } = server;
      return set({ step, ...more });
    }

    const { look } = server;
    if (look && Object.keys(look).length) set({ look });
    let attempt: Attempt | null = null, accepted = false;
    const listener = await host.listen(returned => new Promise((answer, fail) => host.hold(target, take(returned, answer).catch(fail))));
    async function take(returned: string, answer: (right: boolean) => void) {
      // Other programs on this computer can call too.
      if (attempt && !accepted && stateIn(returned) === stateIn(attempt.address)) set({ step: "finishing" });
      const result = await attempt?.finish(returned);
      // The browser can come twice, for example when its page is loaded again. Only the first return counts.
      if (accepted) return answer(false);
      if (!result || !result.ok && result.reason === "invalid-return") {
        // It had the right secret and was wrong all the same, so the browser can still come.
        if (mine.state.step === "finishing") set({ step: "waiting" });
        return answer(false);
      }
      accepted = true;
      mine.close();
      // The browser gets its answer without waiting for the rest.
      answer(true);
      if (result.ok) return conclude(result.value);
      const there = result.reason === "already-signed-in" ? result.connection : undefined;
      set({ ...failed(result), ...(there && { account: host.nameOf(there.account), there: { id: there.id, ended: await host.hasEnded(there) } }) });
    }
    /** The rest after the approval. Unless all of it works and the person still waits for it, nothing of it stays. */
    async function conclude({ connection, added }: { connection: Connection; added: boolean }) {
      const cancelled = new Promise<null>(done => { mine.close = () => done(null); });
      let failure: Failure | null = null;
      try {
        const opened = now === mine ? await Promise.race([cancelled, host.open(connection, target, added)]) : null;
        if (opened?.ok && now === mine) {
          await host.show(connection, look);
          if (now === mine) return set({ step: "done", account: host.nameOf(connection.account), release: server.release });
        }
        if (opened && !opened.ok) failure = opened;
      } catch { failure = { ok: false, reason: "storage" }; }
      const why = failure && failed(failure);
      await host.undo(connection.id, added).catch(() => {});
      if (why) set(why);
    }
    const timer = setTimeout(() => {
      mine.close();
      set({ step: "timed-out" });
    }, timeLimit);
    mine.close = () => {
      mine.close = () => {};
      clearTimeout(timer);
      listener.close();
      attempt?.cancel();
    };
    try {
      attempt = await host.signIn.start({
        baseUrl, allowInsecureHttp, redirectUri: listener.address, connectionId, chooseAccount,
        onlyNew: another, acceptAccount: target.acceptAccount,
      });
    } catch (error) {
      mine.close();
      throw error;
    }
    if (now !== mine) return mine.close();
    mine.browser = attempt.address;
    host.openBrowser(attempt.address);
    set({ step: "waiting" });
  }

  return {
    begin,
    state: () => now?.state ?? null,
    /** The server that the sign-in is for. */
    server: () => now?.target.baseUrl,
    /** After somebody else signed in, the browser lets the person choose. */
    retry: async () => { if (now) await begin(now.target, now.target.another || now.state.step === "wrong-account"); },
    /** The address for the browser, while the app waits for it. */
    browser: () => now?.state.step === "waiting" ? now.browser : undefined,
    stop() {
      stop();
      host.changed();
    },
  };
}
