// Runs the upkeep of Sites in the API process. Each task claims its rows, so several servers can run it at once.
import { sweepMedia } from "@/lib/site-media";
import { runDue } from "@/lib/site-records";
import { recheckReputation } from "@/lib/application/hosted-sites/cloud";
import { importDue } from "@/lib/application/hosted-sites/imports";
import { forgetDeliveries, sendDue } from "@/lib/application/hosted-sites/webhooks";
import { checkTraffic, endSameSite, recheckDomains } from "@/lib/application/hosted-sites/upkeep";

const TICK = 20_000, MINUTE = 60_000;
/** A task and how often it runs. One that fails does not stop the others. */
const tasks: [name: string, every: number, run: (now: number) => Promise<unknown>][] = [
  ["schedules", 0, runDue], ["webhooks", 0, sendDue], ["imports", 0, importDue], ["deliveries", 60 * MINUTE, forgetDeliveries], ["media", 60 * MINUTE, sweepMedia],
  ["domains", 5 * MINUTE, recheckDomains], ["same-site", 5 * MINUTE, endSameSite], ["traffic", 2 * MINUTE, checkTraffic], ["reputation", 60 * MINUTE, recheckReputation],
];

export function startSiteWorker() {
  const last = new Map<string, number>();
  let stopped = false, running: Promise<void> | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  async function turn() {
    for (const [name, every, run] of tasks) {
      const now = Date.now();
      if (stopped || now - (last.get(name) ?? 0) < every) continue;
      last.set(name, now);
      await run(now).catch(error => console.error(`[sites] ${name} failed:`, (error as Error).message));
    }
  }
  function next(wait: number) {
    timer = setTimeout(() => { running = turn().finally(() => { if (!stopped) next(TICK); }); }, wait);
    timer.unref();
  }
  next(1000);
  return { async stop() { stopped = true; clearTimeout(timer); await running; } };
}
