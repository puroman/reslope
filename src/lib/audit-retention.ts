import { setImmediate } from "node:timers/promises";
import { config, environmentSettings } from "./config";
import { rbacTransaction } from "./db";

const tables = ["audit_log", "admin_log", "rbac_audit"] as const;
const counts = () => ({ audit_log: 0, admin_log: 0, rbac_audit: 0 });
type Batch = { now?: number; limit?: number };

// A corrupt override must never authorize deletion, even with an environment default.
function days(row?: { value?: unknown }): number {
  if (!row) return config.auditRetentionDays;
  const { max } = environmentSettings.auditRetentionDays;
  try {
    const n = JSON.parse(String(row.value));
    return Number.isInteger(n) && n > 0 && n <= max ? n : 0;
  } catch { return 0; }
}

export async function pruneAuditLogs({ now = Date.now(), limit = 1000 }: Batch = {}) {
  if (!Number.isSafeInteger(now) || !Number.isInteger(limit) || limit < 1 || limit > 1000)
    throw new Error("Invalid audit retention batch parameters");
  return rbacTransaction(async query => {
    const [saved] = await query("SELECT value FROM settings WHERE scope='global' AND key='auditRetentionDays'");
    const retentionDays = days(saved);
    const deleted = counts();
    if (retentionDays) for (const name of tables) {
      const oldest = `SELECT id FROM ${name} WHERE created_at < $1 ORDER BY created_at,id LIMIT $2`;
      deleted[name] = (await query(`DELETE FROM ${name} WHERE id IN (${oldest}) RETURNING id`,
        [now - 86400000 * retentionDays, limit])).length;
    }
    return { retentionDays, deleted };
  });
}

export async function pruneAuditLogsJob({ now = Date.now(), limit = 1000, budgetMs = 20000 }: Batch & { budgetMs?: number } = {}) {
  if (!(budgetMs > 0 && budgetMs <= 20000)) throw new Error("Invalid audit retention time budget");
  const end = performance.now() + budgetMs;
  const deleted = counts();
  for (let batches = 1; ; batches++) {
    const batch = await pruneAuditLogs({ now, limit });
    for (const name of tables) deleted[name] += batch.deleted[name];
    const more = tables.some(name => batch.deleted[name] === limit);
    if (more) await setImmediate();
    if (!more || performance.now() >= end)
      return { retentionDays: batch.retentionDays, deleted, batches, budgetExhausted: more };
  }
}
