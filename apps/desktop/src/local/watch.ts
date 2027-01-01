import { setTimeout as pause } from "node:timers/promises";
import { reasons, type Reason } from "./reasons";

/** Another try would end the same way. For "in-use" that is so only after `rival`. */
const lasting: Reason[] = ["in-use", "newer", "parts", "no-room", "no-copy", "linked", "linked-restore", "put-back"];

/** Why a start failed, or a library that ran has ended. */
export class Ended extends Error {
  readonly reason: Reason;
  /** There is a copy of the database from before an update, and this version made it. */
  before?: string;
  constructor(reason: Reason, detail: string) { super(detail); this.reason = reason; }
}

export type Step = "folder" | "copy" | "database" | "library";
/** What the person has chosen about the copy of the database: a new version may open the library without one, or the copy takes the place of the database. */
export type Choice = "no-copy" | "put-back";
export type LocalState =
  | { is: "off" }
  /** `restart` counts from 1 after a failure, and is 0 before any. `slow` says what takes longer than usual: the start, or the stop of what ran before it. */
  | { is: "starting"; first: boolean; step: Step; restart: number; slow?: "start" | "stop" }
  | { is: "running"; address: string; since: number }
  | { is: "stopped"; at: number; reason: Reason; restarts: number; before?: string };

export interface Run {
  address: string;
  /** Comes when a part of it has ended by itself. */
  ended: Promise<Ended>;
  stop(): Promise<void>;
}
/** Starts everything, or leaves nothing running and throws. When `signal` comes, it does the second. */
export type Start = (progress: (step: Step, first: boolean) => void, signal: AbortSignal, choice?: Choice) => Promise<Run>;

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
  /** After this long a start or a stop is slow. Nothing ends for it, because a database can take long to repair itself. */
  usual?: { start: number; stop: number };
}

/** Keeps the library running. The database and the server start and stop together, so there is one state and one way back. */
export function watch(start: Start, { say, changed, pauses = [500, 3000, 9000], steady = 5 * 60_000, rival = 30_000, usual = { start: 30_000, stop: 5000 } }: Options) {
  let state: LocalState = { is: "off" }, control = new AbortController(), work: Promise<void> = Promise.resolve();
  let slow: "start" | "stop" | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  function become(next: LocalState) {
    if (next.is !== "starting") clearTimeout(timer);
    state = next.is === "starting" && slow ? { ...next, slow } : next;
    changed();
  }
  /** The restarts after a failed start belong to it, so only a start by the person or after it ran begins this again. */
  function measure(what: "start" | "stop") {
    clearTimeout(timer);
    slow = undefined;
    timer = setTimeout(() => {
      slow = what;
      if (state.is === "starting") become(state);
    }, usual[what]);
  }

  async function run(signal: AbortSignal, choice?: Choice) {
    const stopped = new Promise<null>(done => signal.addEventListener("abort", () => done(null)));
    for (let restarts = 0, since = Date.now(); !signal.aborted;) {
      let ended: Ended | null;
      try {
        const opened = await start((step, first) => { if (!signal.aborted) become({ is: "starting", first, step, restart: restarts }); }, signal, choice);
        since = Date.now();
        if (!signal.aborted) become({ is: "running", address: opened.address, since });
        ended = await Promise.race([opened.ended, stopped]);
        if (ended && Date.now() - since >= steady) restarts = 0;
        // The rest of it is stopped before anybody hears that it can be started again.
        if (ended) say(ended.message);
        await opened.stop();
        since = Date.now();
        if (!signal.aborted) measure("start");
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
        say(reason === "failed" ? "Stopped." : `Stopped. ${reasons[reason]}`);
        return become({ is: "stopped", at: Date.now(), reason, restarts, before: ended!.before });
      }
      become({ is: "starting", first: false, step: "folder", restart: restarts + 1 });
      say(`Restart ${restarts + 1} of ${pauses.length}`);
      await pause(pauses[restarts++], null, { signal }).catch(() => {});
    }
  }

  return {
    state: () => state,
    /** Starts it, or starts it again from the beginning, also while it runs. */
    start(choice?: Choice) {
      control.abort();
      const { signal } = control = new AbortController();
      measure("stop");
      become({ is: "starting", first: false, step: "folder", restart: 0 });
      return work = work.then(() => {
        if (!signal.aborted) measure("start");
        return run(signal, choice);
      });
    },
    /** Comes when nothing runs any more, or after the time that a quit has. */
    async stop() {
      control.abort();
      await work;
      become({ is: "off" });
    },
  };
}
