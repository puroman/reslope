import { connectorIntervalMs, connectorOAuthProvider, isLinearProjectConnector } from "@reslope/contracts/capabilities";
import { randomInt, randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { writeConnectorDocuments } from "@/lib/application/connector-data";
import { readModelInputs } from "@/lib/application/connector-model-data";
import { connectorHeaders, connectorOutputGuard, connectorReads, isModelConnector } from "@/lib/connector-providers";
import { readLinearProject } from "@/lib/connector-linear";
import { linearOAuthConfig, linearToken } from "@/lib/linear-oauth";
import type { ConnectorDocument } from "@/lib/connector-types";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { toSite } from "@/lib/metadata-model";
import { googleDocsOAuthConfig, googleDocsToken } from "@/lib/google-docs-oauth";
import { isGuestUser } from "@/lib/guest";
import { memberRole } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { SafeFetchError, safeFetch } from "@/lib/safe-fetch";
import { open, seal } from "@/lib/secret-box";
import { claimConnectorRun, readConnectorRunKey, readSiteConnectors, recordConnectorRun, reserveModelBudget, rotateConnectorKey, type ConnectorRunOutcome, type ConnectorTrigger } from "@/lib/site-connectors";
import type { Site } from "@/lib/types";

type AuthorizeManualRun = (q: RbacQuery, site: Site) => Promise<Exclude<ConnectorTrigger, "schedule">>;
type RunTrigger = { authorize: AuthorizeManualRun } | "schedule";
const minute = 60_000;
const hour = 60 * minute;
const dayMs = 24 * hour;
const leaseMs = 5 * minute;

function manualRunLimit(lastManual: number | null, now: number) {
  if (lastManual != null && lastManual + minute > now) {
    return { code: "rate_limited", retryAfter: Math.ceil((lastManual + minute - now) / 1000) } as const;
  }
}

export async function checkConnectorRunLimit(siteId: string, name: string) {
  const [row] = await rbacQuery(
    `SELECT manual_run_at FROM site_connectors
     WHERE site_id=$1 AND name=$2 AND state='live' AND sealed IS NOT NULL AND manual_run_at IS NOT NULL`,
    [siteId, name],
  );
  if (row) return manualRunLimit(Number(row.manual_run_at), Date.now());
}

async function prepareRun(slug: string, name: string, trigger: RunTrigger) {
  return rbacTransaction(async q => {
    const [row] = await q(
      `SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL${config.dbDriver === "postgres" ? " FOR UPDATE" : ""}`,
      [slug],
    );
    if (!row) return { code: "not_found" } as const;
    const site = toSite(row);
    const source = trigger === "schedule" ? trigger : await trigger.authorize(q, site);
    if (site.takenDownAt != null || !site.ownerId || !await memberRole(site.tenantId, site.ownerId) ||
        await isGuestUser(site.ownerId)) return { code: "inactive" } as const;

    const current = await readSiteConnectors(q, site.id);
    const connector = current?.connectors.find(item => item.name === name);
    if (!connector || !current) return { code: "not_found" } as const;
    const { declaration } = connector;

    const stored = await readConnectorRunKey(q, site.id, name);
    if (!stored || (connectorOAuthProvider(declaration) && stored.addedBy !== site.ownerId)) return { code: "needs_key" } as const;
    const { host } = connector;
    if (stored.approvedHash !== current.declarationHash || stored.host !== host || stored.state === "needs_approval") {
      return { code: "needs_approval" } as const;
    }
    if (stored.state !== "live") return { code: "stopped" } as const;

    const now = Date.now();
    if (trigger === "schedule" && stored.nextRunAt != null && stored.nextRunAt > now) {
      return { code: "not_due" } as const;
    }
    if (source !== "schedule") {
      const limited = manualRunLimit(stored.manualRunAt, now);
      if (limited) return limited;
    }
    if (stored.leaseUntil != null && stored.leaseUntil > now) return { code: "busy" } as const;

    const lease = randomUUID();
    await claimConnectorRun(q, site.id, name, lease, new Date(now + leaseMs).toISOString(), source, now);
    return { code: "ready", site, declaration, host, key: stored.key, lease, fetchedAt: new Date(now).toISOString() } as const;
  });
}

export async function runConnector(slug: string, name: string, trigger: RunTrigger) {
  const prepared = await prepareRun(slug, name, trigger);
  if (prepared.code !== "ready") return prepared;
  const { site, declaration, host, key, lease, fetchedAt } = prepared;
  const model = isModelConnector(declaration) ? declaration : null;
  const provider = connectorOAuthProvider(declaration);
  const google = provider === "google";

  async function stillCurrent() {
    const [row] = await rbacQuery(
      `SELECT c.name FROM site_connectors c JOIN sites s ON s.id=c.site_id
       WHERE c.site_id=$1 AND c.name=$2 AND c.lease=$3 AND c.lease_until>$4
         AND s.slug=$5 AND s.owner_id=$6 AND s.deleted_at IS NULL AND s.taken_down_at IS NULL
         ${model ? "AND s.current_version_id=$7" : ""}`,
      [site.id, name, lease, new Date(Date.now()).toISOString(), slug, site.ownerId,
        ...(model ? [site.currentVersionId] : [])],
    );
    return Boolean(row) && !!site.ownerId && !!await memberRole(site.tenantId, site.ownerId);
  }

  let outcome: ConnectorRunOutcome = "ok";
  let budgetReset: number | undefined;
  try {
    const inputs = model ? await readModelInputs(site, model) : new Map();
    const reads = connectorReads(declaration, host, inputs);
    const context = { artifactId: site.id, connectorName: name, host, ...(google && { googleOwnerId: site.ownerId! }),
      ...(provider === "linear" && { linearOwnerId: site.ownerId! }) };
    const credential = open(key, context);
    let bearer = credential;
    const guards: ReturnType<typeof connectorOutputGuard>[] = [];
    if (provider) {
      const oauth = google ? googleDocsOAuthConfig() : linearOAuthConfig();
      if (!oauth) throw new Error("Connector authorization is unavailable");
      if (!(await stillCurrent())) return { code: "superseded" } as const;
      const { access, refresh } = await (google ? googleDocsToken : linearToken)(oauth, { refreshToken: credential });
      bearer = access;
      guards.push(connectorOutputGuard(credential));
      if (refresh && refresh !== credential) {
        if (!(await stillCurrent()) || !await rotateConnectorKey(rbacQuery, site.id, name, lease, seal(refresh, context))) {
          return { code: "superseded" } as const;
        }
        guards.push(connectorOutputGuard(refresh));
      }
    }
    const headers = connectorHeaders(declaration, bearer);
    guards.push(connectorOutputGuard(bearer, headers));
    if (model) {
      if (!(await stillCurrent())) return { code: "superseded" } as const;
      const now = new Date(Date.now());
      const day = now.toISOString().slice(0, 10);
      const tokens = reads.reduce((sum, read) => sum + (read.reservedTokens ?? 0), 0);
      if (!await rbacTransaction(q => reserveModelBudget(q, site.id, name, lease, day, reads.length, tokens))) {
        outcome = "budget_paused";
        budgetReset = (Math.floor(now.getTime() / dayMs) + 1) * dayMs;
      }
    }
    const documents = new Map<string, ConnectorDocument>();
    const addDocuments = (batch: ConnectorDocument[]) => {
      for (const document of batch) {
        for (const assertOutputSafe of guards) assertOutputSafe(document);
        if (documents.has(document.path)) throw new Error("Connector requests produced duplicate document paths");
        documents.set(document.path, document);
      }
    };
    if (isLinearProjectConnector(declaration)) {
      for (const request of Object.values(declaration.requests)) {
        addDocuments(await readLinearProject(request, headers, fetchedAt, async () => {
          if (!(await stillCurrent())) throw new Error("Connector run was superseded");
        }));
      }
    }
    for (const read of outcome === "ok" ? reads : []) {
      if (!(await stillCurrent())) return { code: "superseded" } as const;
      const { url, method, body } = read;
      const response = await safeFetch(url, { allowedHost: host, method, headers, body });
      addDocuments(read.documents(await response.json(), fetchedAt));
    }
    if (outcome === "ok") {
      if (!(await stillCurrent())) return { code: "superseded" } as const;
      await writeConnectorDocuments(site.id, name, [...documents.values()], async () => {
        if (!(await stillCurrent())) throw new Error("Connector run was superseded");
      });
    }
  } catch (error) {
    outcome = error instanceof SafeFetchError && (error.status === 401 || (!google && error.status === 403)) ? "key_refused" : "failed";
  }
  if (!(await stillCurrent())) return { code: "superseded" } as const;
  const interval = connectorIntervalMs(declaration.every)!; // Validated when the declaration was read.
  const jitter = randomInt(Math.min(minute, interval / 10));
  const nextRunAt = new Date((budgetReset ?? Math.max(Date.now(), Date.parse(fetchedAt) + interval)) + jitter).toISOString();
  const recorded = await recordConnectorRun(rbacQuery, site.id, name, lease, fetchedAt, outcome, nextRunAt,
    google ? "Google authorization expired or was revoked. Reconnect Google." :
      provider === "linear" ? "Linear authorization expired or was revoked. Reconnect Linear." : undefined);
  return recorded ? { code: outcome, fetchedAt } as const : { code: "superseded" } as const;
}
