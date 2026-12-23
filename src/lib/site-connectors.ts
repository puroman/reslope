import { connectorOAuthProvider, connectorsSchema, LIVE_MODEL_DAILY_LIMITS, type CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { googleDocsHost } from "@/lib/connector-google-docs";
import { sha256hex } from "@/lib/crypto";
import type { RbacQuery } from "@/lib/rbac-store";
import type { SealedSecret } from "@/lib/secret-box";

type Connectors = NonNullable<CapabilityDeclaration["connectors"]>;
type Connector = Connectors[string];
export type ConnectorTrigger = "schedule" | "owner" | "editor" | "agent" | "page";
type ConnectorState = "needs_key" | "live" | "needs_approval" | "stopped";

const catalogHosts = {
  anthropic: "api.anthropic.com",
  openai: "api.openai.com",
  revenuecat: "api.revenuecat.com",
  stripe: "api.stripe.com",
  linear: "api.linear.app",
  github: "api.github.com",
  sentry: "sentry.io",
  notion: "api.notion.com",
  slack: "slack.com",
  google_docs: googleDocsHost,
};

export function connectorHost(declaration: Connector): string {
  return "host" in declaration ? declaration.host.toLowerCase() : catalogHosts[declaration.type];
}

function parseConnectorVersion(capabilities: string) {
  const version = JSON.parse(capabilities) as CapabilityDeclaration;
  const declarations = connectorsSchema.safeParse(version.connectors).data ?? {};
  const scoped = Object.values(declarations).some(declaration =>
    declaration.type === "http" || declaration.type === "anthropic" || declaration.type === "openai" || connectorOAuthProvider(declaration));
  const hash = declarationHash(scoped ? { declarations, db: version.db, approvalVersion: 2 } : declarations);
  return { declarations, hash };
}

function declarationHash(connectors: unknown): string {
  return sha256hex(JSON.stringify(connectors, (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
  }));
}

function timestamp(value: unknown): number | null {
  return value == null ? null : new Date(value as Date | string).getTime();
}

export async function readSiteConnectors(q: RbacQuery, siteId: string) {
  const rows = await q(
    `SELECT v.capabilities, s.owner_id, c.name, c.state, c.approved_hash, c.hint, c.added_by, c.added_at,
            c.stopped_reason, c.last_run_at, c.last_result, c.next_run_at, c.last_trigger
     FROM sites s JOIN versions v ON v.site_id=s.id AND v.id=s.current_version_id
     LEFT JOIN site_connectors c ON c.site_id=s.id
     WHERE s.id=$1 AND s.deleted_at IS NULL`,
    [siteId],
  );
  if (!rows.length) return null;
  const { declarations, hash } = parseConnectorVersion(String(rows[0].capabilities));
  const statuses = new Map(rows.map(row => [row.name, row]));
  const connectors = Object.entries(declarations).map(([name, declaration]) => {
    const stored = statuses.get(name);
    const row = connectorOAuthProvider(declaration) && stored?.added_by != null &&
      stored.added_by !== rows[0].owner_id ? undefined : stored;
    return {
      name, declaration, host: connectorHost(declaration),
      state: (row?.approved_hash && row.approved_hash !== hash ? "needs_approval" : row?.state ?? "needs_key") as ConnectorState,
      hint: (row?.hint ?? null) as string | null,
      addedBy: (row?.added_by ?? null) as string | null,
      addedAt: timestamp(row?.added_at),
      stoppedReason: (row?.stopped_reason ?? null) as string | null,
      lastRunAt: timestamp(row?.last_run_at),
      lastResult: (row?.last_result ?? null) as string | null,
      nextRunAt: timestamp(row?.next_run_at),
      lastTrigger: (row?.last_trigger ?? null) as ConnectorTrigger | null,
    };
  });
  return { declarationHash: hash, connectors };
}

export function connectorStatus({ name, state, lastRunAt, lastResult, nextRunAt, lastTrigger }: NonNullable<Awaited<ReturnType<typeof readSiteConnectors>>>["connectors"][number]) {
  return { name, state, lastRunAt, lastResult, nextRunAt, lastTrigger };
}

const clearKey = "sealed=NULL, wrapped_key=NULL, key_version=NULL, hint=NULL, added_by=NULL, added_at=NULL";
const resetRun = "stopped_reason=NULL, failures=0, next_run_at=NULL, lease=NULL, lease_until=NULL";

type DiscardedKey = { name: string; reason: "host_changed" | "connector_removed" | "credential_type_changed" };

export async function reconcileSiteConnectors(q: RbacQuery, siteId: string, previous: string, next: string): Promise<DiscardedKey[]> {
  const before = parseConnectorVersion(previous);
  const { declarations: after, hash } = parseConnectorVersion(next);
  if (before.hash === hash) return [];

  await q("DELETE FROM connector_google_oauth WHERE site_id=$1", [siteId]);
  const discarded: DiscardedKey[] = [];
  const rows = await q("SELECT name, host, sealed IS NOT NULL AS has_key FROM site_connectors WHERE site_id=$1", [siteId]);
  for (const row of rows) {
    const name = row.name as string;
    if (!Object.hasOwn(after, name)) {
      await q("DELETE FROM site_connectors WHERE site_id=$1 AND name=$2", [siteId, name]);
      if (row.has_key) discarded.push({ name, reason: "connector_removed" });
      continue;
    }
    const host = connectorHost(after[name]);
    const changedHost = host !== row.host;
    const changedCredential = connectorOAuthProvider(before.declarations[name]) !== connectorOAuthProvider(after[name]);
    const discardKey = changedHost || changedCredential;
    await q(
      `UPDATE site_connectors SET host=$3,
         state=CASE WHEN approved_hash IS NOT NULL THEN 'needs_approval' ELSE 'needs_key' END,
         ${resetRun}${discardKey ? `, ${clearKey}` : ""}
       WHERE site_id=$1 AND name=$2`,
      [siteId, name, host],
    );
    if (discardKey && row.has_key) discarded.push({ name, reason: changedHost ? "host_changed" : "credential_type_changed" });
  }
  return discarded;
}

export async function storeConnectorKey(
  q: RbacQuery, siteId: string, name: string, host: string, hash: string,
  sealed: SealedSecret, hint: string | null, actorId: string,
): Promise<void> {
  await q(
    `INSERT INTO site_connectors (site_id, name, host, sealed, wrapped_key, key_version, hint, added_by, added_at, approved_hash, state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'live')
     ON CONFLICT (site_id, name) DO UPDATE SET
       sealed=excluded.sealed, wrapped_key=excluded.wrapped_key, key_version=excluded.key_version,
       hint=excluded.hint, added_by=excluded.added_by, added_at=excluded.added_at,
       approved_hash=COALESCE(site_connectors.approved_hash, excluded.approved_hash),
       state=CASE WHEN COALESCE(site_connectors.approved_hash, excluded.approved_hash)=excluded.approved_hash
                       AND site_connectors.state<>'needs_approval' THEN 'live' ELSE 'needs_approval' END,
       ${resetRun}`,
    [siteId, name, host, sealed.sealed, sealed.wrappedKey, sealed.keyVersion, hint, actorId, new Date().toISOString(), hash],
  );
}

export async function removeConnectorKey(q: RbacQuery, siteId: string, name: string): Promise<boolean> {
  const [removed] = await q(
    `UPDATE site_connectors SET ${clearKey}, ${resetRun}, approved_hash=NULL, state='needs_key'
     WHERE site_id=$1 AND name=$2 AND sealed IS NOT NULL RETURNING name`,
    [siteId, name],
  );
  return Boolean(removed);
}

export async function clearGoogleDocsOwnership(q: RbacQuery, siteId: string) {
  await q("DELETE FROM connector_google_oauth WHERE site_id=$1", [siteId]);
  const current = await readSiteConnectors(q, siteId);
  const removed: string[] = [];
  for (const connector of current?.connectors ?? []) {
    if (connector.declaration.type === "google_docs" && await removeConnectorKey(q, siteId, connector.name)) {
      removed.push(connector.name);
    }
  }
  return removed;
}

export async function approveConnectorDeclaration(q: RbacQuery, siteId: string, name: string, host: string, hash: string): Promise<boolean> {
  const [approved] = await q(
    `INSERT INTO site_connectors (site_id, name, host, approved_hash, state)
     VALUES ($1, $2, $3, $4, 'needs_key')
     ON CONFLICT (site_id, name) DO UPDATE SET approved_hash=excluded.approved_hash,
       state=CASE WHEN site_connectors.sealed IS NULL THEN 'needs_key' ELSE 'live' END,
       ${resetRun}
     WHERE site_connectors.approved_hash IS NULL OR site_connectors.approved_hash<>excluded.approved_hash
       OR site_connectors.state='needs_approval'
     RETURNING name`,
    [siteId, name, host, hash],
  );
  return Boolean(approved);
}

export async function readConnectorRunKey(q: RbacQuery, siteId: string, name: string) {
  const [row] = await q(
    `SELECT host, approved_hash, state, sealed, wrapped_key, key_version, added_by, next_run_at, lease_until, manual_run_at
     FROM site_connectors WHERE site_id=$1 AND name=$2`,
    [siteId, name],
  );
  if (!row?.sealed || !row.wrapped_key || !row.key_version) return null;
  return {
    host: row.host as string,
    addedBy: row.added_by as string | null,
    approvedHash: row.approved_hash as string | null,
    state: row.state as ConnectorState,
    nextRunAt: timestamp(row.next_run_at),
    leaseUntil: timestamp(row.lease_until),
    manualRunAt: row.manual_run_at == null ? null : Number(row.manual_run_at),
    key: {
      sealed: Buffer.from(row.sealed as Uint8Array),
      wrappedKey: Buffer.from(row.wrapped_key as Uint8Array),
      keyVersion: row.key_version as string,
    },
  };
}

export async function rotateConnectorKey(q: RbacQuery, siteId: string, name: string, lease: string, key: SealedSecret) {
  const [row] = await q(
    `UPDATE site_connectors SET sealed=$4, wrapped_key=$5, key_version=$6
     WHERE site_id=$1 AND name=$2 AND lease=$3 RETURNING name`,
    [siteId, name, lease, key.sealed, key.wrappedKey, key.keyVersion],
  );
  return Boolean(row);
}

export async function claimConnectorRun(q: RbacQuery, siteId: string, name: string, lease: string, until: string, trigger: ConnectorTrigger, now: number) {
  await q(
    `UPDATE site_connectors SET lease=$3, lease_until=$4, last_trigger=$5,
       manual_run_at=CASE WHEN $5='schedule' THEN manual_run_at ELSE $6 END
     WHERE site_id=$1 AND name=$2`,
    [siteId, name, lease, until, trigger, now],
  );
}

export type ConnectorRunOutcome = "ok" | "key_refused" | "failed" | "budget_paused";

export async function reserveModelBudget(
  q: RbacQuery, siteId: string, name: string, lease: string, day: string, calls: number, tokens: number,
): Promise<boolean> {
  const limits = LIVE_MODEL_DAILY_LIMITS;
  if (calls > limits.calls || tokens > limits.tokens) throw new Error("This connector run exceeds the daily model budget");
  await q("DELETE FROM connector_model_usage WHERE site_id=$1 AND day<$2", [siteId, day]);
  const [reserved] = await q(
    `INSERT INTO connector_model_usage (site_id, name, day, calls, tokens)
     SELECT site_id, name, $4, $5, $6 FROM site_connectors
     WHERE site_id=$1 AND name=$2 AND lease=$3
     ON CONFLICT (site_id, name) DO UPDATE SET
       calls=connector_model_usage.calls+excluded.calls, tokens=connector_model_usage.tokens+excluded.tokens
     WHERE connector_model_usage.day=excluded.day
       AND connector_model_usage.calls+excluded.calls<=$7 AND connector_model_usage.tokens+excluded.tokens<=$8
     RETURNING name`,
    [siteId, name, lease, day, calls, tokens, limits.calls, limits.tokens],
  );
  return Boolean(reserved);
}

export async function recordConnectorRun(
  q: RbacQuery, siteId: string, name: string, lease: string, at: string, outcome: ConnectorRunOutcome, next: string,
  keyRefusedReason = "Provider refused the connector key.",
): Promise<boolean> {
  const [recorded] = await q(
    `UPDATE site_connectors SET last_run_at=$4, last_result=$5,
       failures=CASE WHEN $5='ok' THEN 0 WHEN $5='budget_paused' THEN failures ELSE failures+1 END,
       state=CASE WHEN $5='key_refused' OR ($5='failed' AND failures>=4) THEN 'stopped' ELSE state END,
       stopped_reason=CASE WHEN $5='key_refused' THEN $7
                           WHEN $5='failed' AND failures>=4 THEN 'Five consecutive connector runs failed.'
                           ELSE NULL END,
       next_run_at=$6, lease=NULL, lease_until=NULL
     WHERE site_id=$1 AND name=$2 AND lease=$3
     RETURNING name`,
    [siteId, name, lease, at, outcome, next, keyRefusedReason],
  );
  return Boolean(recorded);
}
