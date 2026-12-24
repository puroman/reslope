import type { Account, Connection } from "@reslope/connections";
import type { Attempt, Reason, SignIn } from "@reslope/connections/sign-in";

/** The server to sign in to. With a connection, `expected` is the person who has to sign in to it again. */
export interface Target { baseUrl: string; allowInsecureHttp: boolean; name: string; address: string; connectionId?: string; expected?: string }

/** Where a sign-in is, or how it ended. `off` is a server without any sign-in. */
export type Step = "starting" | "waiting" | "done" | "off" | Exclude<Reason, "invalid-return" | "signed-out">;

/** What the screen may know. The address that the browser opens is not part of it. */
export interface SigningIn {
  step: Step;
  name: string;
  address: string;
  expected?: string;
  /** Who signed in. */
  account?: string;
  release?: string;
}

export interface Host {
  signIn: Pick<SignIn, "start">;
  /** Whether this computer can keep a sign-in without storing it as plain text. */
  canKeep(): boolean;
  /** What the server can do. Fails if it gives no answer. */
  ask(target: Target): Promise<{ can: "ready" | "off" | "too-old"; release?: string }>;
  /** Waits for the browser at an address of this computer. `arrive` says whether the return was the right one. */
  listen(arrive: (returned: string) => Promise<boolean>): Promise<{ address: string; close(): void }>;
  openBrowser(address: string): void;
  changed(): void;
  /** Runs once the tokens are stored and before the screen says so. */
  finished(connection: Connection, target: Target, added: boolean): Promise<void>;
}

const timeLimit = 10 * 60_000;
export const nameOf = ({ email, displayName }: Account = {}) => email ?? displayName;

/** Takes a person through the browser and back, for one server at a time. */
export function createSignInFlow(host: Host) {
  interface Run { target: Target; state: SigningIn; browser?: string; close(): void }
  let now: Run | null = null;

  function stop() {
    now?.close();
    now = null;
  }

  async function begin(target: Target, chooseAccount = false) {
    stop();
    const { baseUrl, allowInsecureHttp, connectionId, name, address, expected } = target;
    const mine: Run = now = { target, state: { step: "starting", name, address, expected }, close() {} };
    function set(more: Partial<SigningIn>) {
      if (now !== mine) return;
      mine.state = { ...mine.state, ...more };
      host.changed();
    }
    host.changed();
    if (!host.canKeep()) return set({ step: "storage" });
    const server = await host.ask(target).catch(() => null);
    if (server?.can !== "ready") return set({ step: server?.can ?? "offline", release: server?.release });

    let attempt: Attempt | null = null;
    const listener = await host.listen(async returned => {
      const result = await attempt?.finish(returned);
      if (!result || !result.ok && result.reason === "invalid-return") return false;
      mine.close();
      // The browser gets its answer without waiting for the rest.
      if (result.ok) {
        const { connection, added } = result.value;
        void host.finished(connection, target, added).then(() => set({ step: "done", account: nameOf(connection.account), release: server.release }));
      } else {
        // The connection was removed while the browser was open.
        const step = result.reason === "signed-out" ? "expired" : result.reason;
        set({ step, ...("account" in result && { account: nameOf(result.account) }), ...("release" in result && { release: result.release }) });
      }
      return true;
    });
    const timer = setTimeout(() => {
      mine.close();
      set({ step: "expired" });
    }, timeLimit);
    mine.close = () => {
      mine.close = () => {};
      clearTimeout(timer);
      listener.close();
      attempt?.cancel();
    };
    try {
      attempt = await host.signIn.start({ baseUrl, allowInsecureHttp, redirectUri: listener.address, connectionId, chooseAccount });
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
    /** After somebody else signed in, the browser lets the person choose. */
    retry: async () => { if (now) await begin(now.target, now.state.step === "wrong-account"); },
    /** The address for the browser, while the app waits for it. */
    browser: () => now?.state.step === "waiting" ? now.browser : undefined,
    stop() {
      stop();
      host.changed();
    },
  };
}
