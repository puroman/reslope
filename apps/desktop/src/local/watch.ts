import { setTimeout as pause } from "node:timers/promises";
import { translatorFor } from "@reslope/contracts/i18n";

const t = translatorFor("en");
/** Why the library is not running, in the words that the app shows. */
export const reasons = {
  "disk-full": t("The disk is full."),
  "in-use": t("Another copy of the app has this library open."),
  newer: t("A newer version of the app has used this library. Update the app to open it."),
  parts: t("A part of the app is missing or damaged. Install the app again."),
  failed: t("The library could not be started. The log says more."),
};
export type Reason = keyof typeof reasons;
/** Another try would end the same way. For "in-use" that is so only after `rival`. */
const lasting: Reason[] = ["in-use", "newer", "parts"];

/** Why a start failed, or a library that ran has ended. */
export class Ended extends Error {
  readonly reason: Reason;
  constructor(reason: Reason, detail: string) { super(detail); this.reason = reason; }
}

export type Step = "folder" | "database" | "library";
export type LocalState =
  | { is: "off" }
  /** `restart` counts from 1 after a failure, and is 0 before any. */
  | { is: "starting"; first: boolean; step: Step; restart: number }
  | { is: "running"; address: string; since: number }
  | { is: "stopped"; at: number; reason: Reason; restarts: number };

export interface Run {
  address: string;
  /** Comes when a part of it has ended by itself. */
  ended: Promise<Ended>;
  stop(): Promise<void>;
}
/** Starts everything, or leaves nothing running and throws. When `signal` comes, it does the second. */
export type Start = (progress: (step: Step, first: boolean) => void, signal: AbortSignal) => Promise<Run>;

interface Options {
  say(text: string): void;
  changed(): void;
  /** How long to wait before each restart. After the last one it stays stopped. */
  pauses?: number[];
  /** After running this long, the next failure counts as the first one again. */
  steady?: number;
  /**
   * How long a library that is in use counts as one that is still ending. When the app is opened again right after a quit, its own programs can have it:
   * the server for 6 s, and then the database for up to 20 s, until the keeper uses force.
   */
  rival?: number;
}

/** Keeps the library running. The database and the server start and stop together, so there is one state and one way back. */
export function watch(start: Start, { say, changed, pauses = [500, 3000, 9000], steady = 5 * 60_000, rival = 30_000 }: Options) {
  let state: LocalState = { is: "off" }, control = new AbortController(), work: Promise<void> = Promise.resolve();
  function become(next: LocalState) {
    state = next;
    changed();
  }

  async function run(signal: AbortSignal) {
    const stopped = new Promise<null>(done => signal.addEventListener("abort", () => done(null)));
    for (let restarts = 0, since = Date.now(); !signal.aborted;) {
      let ended: Ended | null;
      try {
        const opened = await start((step, first) => { if (!signal.aborted) become({ is: "starting", first, step, restart: restarts }); }, signal);
        since = Date.now();
        if (!signal.aborted) become({ is: "running", address: opened.address, since });
        ended = await Promise.race([opened.ended, stopped]);
        if (ended && Date.now() - since >= steady) restarts = 0;
        // The rest of it is stopped before anybody hears that it can be started again.
        if (ended) say(ended.message);
        await opened.stop();
        since = Date.now();
      } catch (error) {
        ended = error instanceof Ended ? error : new Ended("failed", String(error));
        if (!signal.aborted) say(ended.message);
      }
      if (signal.aborted) return;
      const { reason } = ended!;
      if (reason === "in-use" && Date.now() - since < rival) {
        await pause(200, null, { signal }).catch(() => {});
        continue;
      }
      if (lasting.includes(reason) || restarts >= pauses.length) {
        say(`Stopped. ${reasons[reason]}`);
        return become({ is: "stopped", at: Date.now(), reason, restarts });
      }
      become({ is: "starting", first: false, step: "folder", restart: restarts + 1 });
      say(`Restart ${restarts + 1} of ${pauses.length}`);
      await pause(pauses[restarts++], null, { signal }).catch(() => {});
    }
  }

  return {
    state: () => state,
    /** Starts it, or starts it again from the beginning, also while it runs. */
    start() {
      control.abort();
      const { signal } = control = new AbortController();
      become({ is: "starting", first: false, step: "folder", restart: 0 });
      return work = work.then(() => run(signal));
    },
    /** Comes when nothing runs any more, or after the time that a quit has. */
    async stop() {
      control.abort();
      await work;
      become({ is: "off" });
    },
  };
}
