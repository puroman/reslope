// Gives work to threads and ends a thread that computes for too long. A page, a rules file or a plugin can then stop itself and nobody else.
import { PluginError, type Ask, type Callbacks, type Tasks, type Told } from "./jobs";

/** The work took too long and was ended. */
export class StoppedError extends Error { name = "StoppedError"; }
/** Too much other work is waiting. */
export class BusyError extends Error { name = "BusyError"; }

interface Job { owner: string; ask: Ask; callbacks: Callbacks; resolve(value: unknown): void; reject(error: Error): void }
interface Thread { worker: Worker & { ref?(): void; unref?(): void }; ready: boolean; job: Job | null }
const QUEUE = 200, MOST_WAITING = 60_000;

/** `file` is the built worker.ts. `seconds` counts only what a thread computes itself, and not while it waits for a file or a record. */
export function pool(file: URL, { size, seconds = 5 }: { size: number; seconds?: number }) {
  const threads = new Set<Thread>(), queue: Job[] = [];
  function open(): Thread {
    const thread: Thread = { worker: new Worker(file, { type: "module" }), ready: false, job: null };
    threads.add(thread);
    return thread;
  }
  function start(thread: Thread, job: Job) {
    let timer: ReturnType<typeof setTimeout> | undefined, asked = 0, left = seconds * 1000, since = 0;
    const { worker } = thread, end = (settle: () => void) => { clearTimeout(timer); clearTimeout(whole); thread.job = null; settle(); next(); };
    const stop = (error: Error) => { threads.delete(thread); worker.terminate(); end(() => job.reject(error)); };
    const whole = setTimeout(() => stop(new StoppedError("It took too long.")), MOST_WAITING);
    const count = () => { since = Date.now(); timer = setTimeout(() => stop(new StoppedError("It took too long.")), left); };
    const pause = () => { clearTimeout(timer); left -= Date.now() - since; };
    thread.job = job;
    worker.ref?.();
    worker.onerror = event => { event.preventDefault?.(); stop(new Error(`The thread failed: ${event.message}`)); };
    worker.onmessage = ({ data }: { data: Told }) => {
      if (thread.job !== job) return;
      if ("ready" in data) { thread.ready = true; count(); return; }
      if ("done" in data) {
        worker.unref?.();
        return end(() => "value" in data.done ? job.resolve(data.done.value) : job.reject(new (data.done.plugin ? PluginError : Error)(data.done.error)));
      }
      if (!asked++) pause();
      const callback = Object.hasOwn(job.callbacks, data.name) ? job.callbacks[data.name as keyof Callbacks] as (...values: unknown[]) => Promise<unknown> : null;
      void Promise.resolve().then(() => { if (!callback) throw new Error(`${data.name} is not available here.`); return callback(...data.values); })
        .then(value => ({ answer: data.ask, value }), (error: Error) => ({ answer: data.ask, error: error.message })).then(answer => {
          if (thread.job !== job) return;
          if (!--asked) count();
          worker.postMessage(answer satisfies Ask);
        });
    };
    // A new thread reads its code first, which does not count.
    if (thread.ready) count();
    worker.postMessage(job.ask);
  }
  /** One owner never gets every thread, so the sites of others go on. */
  const most = Math.max(1, size - 1), working = (owner: string) => [...threads].filter(({ job }) => job?.owner === owner).length;
  function next() {
    for (;;) {
      const thread = [...threads].find(one => !one.job);
      if (!thread && threads.size >= size) return;
      const index = queue.findIndex(({ owner }) => working(owner) < most);
      if (index < 0) return;
      start(thread ?? open(), queue.splice(index, 1)[0]);
    }
  }
  return {
    run<T extends keyof Tasks>(owner: string, task: T, input: Parameters<Tasks[T]>[0], callbacks: Callbacks = {}): ReturnType<Tasks[T]> {
      return new Promise((resolve, reject) => {
        if (queue.filter(one => one.owner === owner).length >= QUEUE / 2 || queue.length >= QUEUE) return reject(new BusyError("Too much work is waiting."));
        queue.push({ owner, ask: { task, input }, callbacks, resolve, reject });
        next();
      }) as ReturnType<Tasks[T]>;
    },
  };
}
export type Pool = ReturnType<typeof pool>;
