// Website and package readers use separate clients but share one memory budget.
const entries = new Map<string, Uint8Array>();
const pending = new Map<string, Promise<Uint8Array>>();
const lanes = [Promise.resolve(), Promise.resolve()];
let used = 0;

export function clearCache() {
  entries.clear();
  used = 0;
}

function drop(key: string) {
  used -= entries.get(key)?.length ?? 0;
  entries.delete(key);
}

export function forget(prefix: string) {
  if (!prefix.endsWith("/")) return drop(prefix);
  for (const name of entries.keys()) if (name.startsWith(prefix)) drop(name);
}

export function cached(key: string) {
  const value = entries.get(key);
  if (value) {
    entries.delete(key);
    entries.set(key, value);
  }
  return value;
}

export function remember(key: string, value: Uint8Array, budget: number) {
  drop(key);
  if (value.length > budget) return;
  for (const oldest of entries.keys()) {
    if (used + value.length <= budget) break;
    drop(oldest);
  }
  entries.set(key, value);
  used += value.length;
}

// A burst of reads of the same packed file shares one unpack operation.
export async function restore(key: string, budget: number, unpack: () => Promise<Uint8Array>) {
  const known = cached(key) ?? pending.get(key);
  if (known) return known;
  const task = lanes.shift()!.then(unpack);
  lanes.push(task.then(() => {}, () => {}));
  pending.set(key, task);
  try {
    const bytes = await task;
    remember(key, bytes, budget);
    return bytes;
  } finally {
    pending.delete(key);
  }
}
