export type PathKind = "directory" | "file" | "missing";
export type Entry = { key: string; byteSize: number; modifiedAt: number };
export type Slice = { total: number; bytes: Uint8Array };
export type ReadOptions = { range?: [number, number]; cache?: boolean; immutable?: boolean; root: string };
export type WriteOptions = { mime?: string; private?: boolean; immutable?: boolean; cache?: boolean; staging?: string };

// Keys have already passed the naming rules. A trailing slash addresses a whole tree.
export interface Objects {
  get(key: string, options: ReadOptions): Promise<Slice>;
  put(key: string, body: Uint8Array | ReadableStream<Uint8Array>, options?: WriteOptions): Promise<void>;
  inspect(key: string, directory?: boolean): Promise<{ kind: PathKind; size: number | null }>;
  scan(prefix: string, scope?: "inventory" | "immutable" | "names"): AsyncIterable<Entry>;
  remove(key: string, immutable?: boolean): Promise<void>;
  copyTree(from: string, to: string, validate: (path: string) => string): Promise<void>;
  missing(error: unknown): boolean;
}

export class StorageError extends Error {
  name = "StorageError";
  constructor(message = "storage error") { super(message); }
}
export class UnsafeObjectPath extends StorageError {}
export class PackedRangeError extends StorageError {}

// Cleanup can start only after the last in-flight write has settled.
export async function mapLimit<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>) {
  const queue = items.values();
  let stopped = false;
  async function drain() {
    try {
      for (const item of queue) {
        if (stopped) return;
        await work(item);
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  const workers = Array.from({ length: Math.min(width, items.length) }, drain);
  const failure = (await Promise.allSettled(workers)).find(result => result.status === "rejected");
  if (failure) throw failure.reason;
}
