/** One request of the page. Its signal aborts as soon as the request ends, for whatever reason. */
export type Task = { kind: "data" | "runtime" | "publication"; signal: AbortSignal; finish: () => void };

export function taskList(limit: number) {
  const tasks = new Map<number, Task>();
  return {
    has: (id: number) => tasks.has(id),
    entries: () => [...tasks],
    full: () => tasks.size >= limit,
    start(id: number, kind: Task["kind"]) {
      const controller = new AbortController();
      const task: Task = { kind, signal: controller.signal, finish: () => {
        if (tasks.get(id) === task) tasks.delete(id);
        controller.abort();
      } };
      tasks.set(id, task);
      return task;
    },
  };
}
export type TaskList = ReturnType<typeof taskList>;
