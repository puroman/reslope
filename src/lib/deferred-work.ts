import { AsyncLocalStorage } from "node:async_hooks";

type Task = () => Promise<unknown>;
const scope = new AsyncLocalStorage<(task: Task) => void>();
const pending = new Set<Promise<unknown>>();

export function withAfterResponse<T>(schedule: (run: () => void) => void, work: () => T): T {
  return scope.run(task => schedule(() => afterResponseNow(task)), work);
}

export function trackResponseWork(task: Promise<unknown>): void {
  // Bookkeeping errors must never change the outcome of the request.
  const work = task.catch(() => {});
  pending.add(work);
  void work.then(() => pending.delete(work));
}

function afterResponseNow(task: Task): void {
  trackResponseWork(task());
}

export function afterResponse(task: Task): void {
  const schedule = scope.getStore();
  if (schedule) schedule(task);
  else afterResponseNow(task);
}

export async function drainAfterResponseWork(): Promise<void> {
  while (pending.size) await Promise.all(pending);
}

export { drainAfterResponseWork as flushAfterResponseForTests };
