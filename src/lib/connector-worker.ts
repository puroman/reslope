import { runConnector } from "@/lib/application/connector-runner";
import { rbacQuery } from "@/lib/db";

const pollMs = 30_000;

export async function runNextScheduledConnector(now = new Date(Date.now()).toISOString()): Promise<boolean> {
  const candidates = await rbacQuery(
    `SELECT s.slug, c.name FROM site_connectors c JOIN sites s ON s.id=c.site_id
     WHERE s.deleted_at IS NULL AND s.taken_down_at IS NULL
       AND c.state='live' AND (c.next_run_at IS NULL OR c.next_run_at<=$1)
       AND (c.lease_until IS NULL OR c.lease_until<=$1)
     ORDER BY CASE WHEN c.next_run_at IS NULL THEN 0 ELSE 1 END, c.next_run_at, c.site_id, c.name`,
    [now],
  );
  for (const { slug, name } of candidates) {
    const { code } = await runConnector(String(slug), String(name), "schedule");
    if (code === "ok" || code === "failed" || code === "key_refused" || code === "budget_paused" || code === "superseded") return true;
  }
  return false;
}

async function delayUntilNextPoll(scannedThrough: string) {
  const [row] = await rbacQuery(
    `SELECT MIN(c.next_run_at) AS due FROM site_connectors c JOIN sites s ON s.id=c.site_id
     WHERE s.deleted_at IS NULL AND s.taken_down_at IS NULL
       AND c.state='live' AND c.next_run_at>$1
       AND (c.lease_until IS NULL OR c.lease_until<=c.next_run_at)`,
    [scannedThrough],
  );
  return row?.due == null ? pollMs : Math.min(pollMs, Math.max(1, new Date(row.due as Date | string).getTime() - Date.now()));
}

export function startConnectorWorker() {
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void>;
  const tick = async () => {
    let delay = pollMs;
    try {
      while (!stopping) {
        // Reuse the cutoff so deadlines crossed during the scan still wake us.
        const cutoff = new Date(Date.now()).toISOString();
        if (await runNextScheduledConnector(cutoff)) continue;
        if (!stopping) delay = await delayUntilNextPoll(cutoff);
        break;
      }
    } catch {
      console.error("[connector-worker] Could not process the connector schedule.");
    }
    if (!stopping) {
      timer = setTimeout(() => { inFlight = tick(); }, delay);
      timer.unref();
    }
  };
  inFlight = tick();
  return { async stop() {
    stopping = true;
    clearTimeout(timer);
    await inFlight;
  } };
}
