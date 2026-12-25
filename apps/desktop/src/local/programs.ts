import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";
import type { Log, Part } from "./log";
import type { Reason } from "./reasons";
import { Ended } from "./watch";

/**
 * What the last lines of a program say about its end. The programs get no language, so these are always in English.
 * Once a program is ready, its lines can come from what people publish, or be about something that does no harm. Then only a full disk counts, because that stops nothing for good.
 */
const signs: [Reason, RegExp][] = [
  // The server gives only PostgreSQL's code for it.
  ["disk-full", /No space left on device|ENOSPC|quota exceeded|PostgreSQL \(53100\)/i],
  ["in-use", /another app has this library open|no app has started|Another Reslope server is using this library/],
  ["newer", /A newer version of Reslope has used this library/],
  ["parts", /Library not loaded|error while loading shared libraries|Module not found|Cannot find (module|package)|keeper: postgres:/],
];

export interface Program {
  child: ChildProcess;
  /** What it ended with, a number or the name of a signal. */
  end: Promise<number | string>;
  /** The same as a reason. */
  failure: Promise<Ended>;
  /** It has said that it is ready. */
  ready: boolean;
}

/** Starts a program of the app. What it writes goes to the log, except for the fourth pipe, which only the caller reads. */
export function run(part: Part, log: Log, file: string, values: string[], { env, cwd, input }: { env: Record<string, string>; cwd?: string; input?: string }): Program {
  const child = spawn(file, values, { env, cwd, stdio: ["pipe", "pipe", "pipe", "pipe"] }), last: string[] = [];
  let missing = false;
  for (const stream of child.stdio) stream?.on("error", () => {});
  // The database's tools only say there that all is well.
  if (part === "db") child.stdout!.resume();
  for (const input of part === "db" ? [child.stderr] : [child.stdout, child.stderr]) createInterface({ input: input! }).on("line", line => {
    last.push(line);
    if (last.length > 20) last.shift();
    log.write(part, line);
  });
  if (input !== undefined) (child.stdin as Writable).end(input);
  const end = new Promise<number | string>(done => {
    child.once("exit", (code, signal) => done(code ?? signal ?? "nothing"));
    child.once("error", error => {
      missing = true;
      log.write(part, error.message);
      done("no start");
    });
  });
  const program = { child, end, ready: false } as Program;
  program.failure = end.then(async code => {
    // Its last lines can arrive after its end. A database without its keeper keeps the pipe open, so nobody waits for that to close.
    await pause(50);
    const reason = missing ? "parts" : signs.find(([reason, words]) => (!program.ready || reason === "disk-full") && words.test(last.join("\n")))?.[0] ?? "failed";
    return new Ended(reason, `${part === "db" ? "The database" : "The server"} ended with ${code}`);
  });
  return program;
}

/** The first line that a program writes to a pipe, which says that it is ready, or the failure if it ends before. */
export function firstLine(program: Program, pipe: Readable | Writable | null | undefined) {
  const line = new Promise<string>(done => createInterface({ input: pipe as Readable }).once("line", text => {
    program.ready = true;
    done(text);
  }));
  return Promise.race([line, program.failure.then(ended => { throw ended; })]);
}

/** What it ended with, or nothing if it has not ended in this time. */
export const within = ({ end }: Program, ms: number) => Promise.race([end, pause(Math.max(0, ms), undefined, { ref: false })]);
