import { setImmediate } from "node:timers/promises";
import { config } from "./config";
import { pruneShareViews, pruneSiteViews } from "./db-shares";

export async function pruneViewDetails(now = Date.now()): Promise<number> {
  const retention = config.viewRetentionDays;
  if (!retention) return 0;
  const cutoff = now - 86400000 * retention;
  const start = performance.now();
  let total = 0;
  let first = true;
  for (let round = [pruneShareViews, pruneSiteViews]; round.length;) {
    const next: typeof round = [];
    for (const remove of round) {
      if (!first) await setImmediate();
      first = false;
      if (performance.now() - start >= 20000) return total;
      const n = await remove(cutoff);
      total += n;
      if (n === 1000) next.push(remove);
    }
    round = next;
  }
  return total;
}
