import { z } from "zod";
import type { Library } from "@/data";

/** The parts of a library that are filters. */
export const parts = ["owned", "collab", "recent", "public"] as const;
export type Part = (typeof parts)[number];

/** What narrows a list down, as in the browser. */
export interface Filter {
  part?: Part;
  tags: string[];
  /** The one it is in. */
  folder?: { id: string; name: string };
  /** It is about the collections, and not about artifacts. */
  collections?: true;
}

const tags = z.array(z.string().min(1).max(200));
const shape = z.object({ part: z.enum(parts).optional(), tags, folder: z.object({ id: z.string().min(1), name: z.string() }).optional(), collections: z.literal(true).optional() });

const keyOf = ({ part, tags, folder, collections }: Filter) => JSON.stringify([part ?? "", folder?.id ?? "", collections ?? false, ...[...tags].sort()]);
export const sameFilter = (a: Filter, b?: Filter) => b !== undefined && keyOf(a) === keyOf(b);

/** Undefined for a list that nothing narrows down. */
export const filterOf = (filter: Filter): Filter | undefined => filter.part || filter.tags.length ? filter : undefined;

/** From a route, which can say anything. */
export function readFilter(text: string | undefined): Filter | undefined {
  try { return filterOf(shape.parse(JSON.parse(text ?? ""))); } catch { return undefined; }
}

type Kept = { read: () => string | null; write: (text: string) => void; remove: () => void };

/** The filters that a person keeps in the sidebar: a preference of this device, separate for each account. */
export function createFilterPins(fileOf: (id: string) => Kept) {
  const known = new Map<string, Filter[]>(), listeners = new Set<() => void>();
  const of = ({ id }: Pick<Library, "id">) => {
    let pins = known.get(id);
    if (!pins) {
      try { pins = z.array(shape).parse(JSON.parse(fileOf(id).read() ?? "[]")); } catch { pins = []; }
      known.set(id, pins);
    }
    return pins;
  };
  return {
    of,
    set({ id }: Pick<Library, "id">, next: Filter[]) {
      known.set(id, next);
      try { if (next.length) fileOf(id).write(JSON.stringify(next)); else fileOf(id).remove(); } catch { /* When storage is full they last until the app closes. */ }
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    drop(id: string) {
      known.delete(id);
      fileOf(id).remove();
    },
  };
}
