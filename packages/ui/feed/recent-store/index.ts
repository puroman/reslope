import { readLocal, writeLocal } from "../../local-store";
import { parseRecent, RECENT_KEY, removeRecent, serializeRecent, type RecentEntry } from "../core/history";

export async function updateRecent(edit: (current: RecentEntry[]) => RecentEntry[]) {
  let entered = false;
  function commit() {
    entered = true;
    const current = parseRecent(readLocal(RECENT_KEY));
    writeLocal(RECENT_KEY, serializeRecent(edit(current)));
  }
  const locks = globalThis.navigator?.locks;
  if (!locks) return commit();
  try { await locks.request(RECENT_KEY, commit); } catch (error) {
    if (entered) throw error;
    commit();
  }
}

export const forgetRecent = (slug: string) => updateRecent(current => removeRecent(current, slug));
