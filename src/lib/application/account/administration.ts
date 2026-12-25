import { z } from "zod";
import {
  adminChange, disableUser, enableUser, expireAnonymousSitesJob, isAdminUser, purgeDeletedSites,
  recordAdminAction, requireAdmin, requireAdminWrite, type AdminActor,
} from "@/lib/admin";
import { errorResponse, json } from "@/lib/api-http";
import { pruneAuditLogsJob } from "@/lib/audit-retention";
import { rbacQuery } from "@/lib/db";
import { listUsersAdmin } from "@/lib/db-admin";
import { previewSecretStatus, rotatePreviewSecret } from "@/lib/preview-secret";
import { checkRateLimit } from "@/lib/ratelimit";
import { reconcileOrphans } from "@/lib/reconcile";
import { maintainContentIndex } from "@/lib/retrieval/content-index";
import { policy } from "@/lib/settings";
import type { User } from "@/lib/types";
import { sweepExpiredSessions } from "@/lib/upload-session";

function admin<Args extends unknown[]>(authorize: typeof requireAdmin,
  run: (request: Request, actor: AdminActor, ...args: Args) => Promise<unknown>) {
  return async (request: Request, ...args: Args) => {
    try {
      checkRateLimit(request);
      const result = await run(request, await authorize(request), ...args);
      return result instanceof Response ? result : json(result);
    } catch (error) { return errorResponse(error); }
  };
}

function profile<T extends User>({ providerSubject, ...fields }: T) {
  void providerSubject;
  return fields;
}

const filters = z.object({
  q: z.string().trim().max(200).default(""),
  sort: z.enum(["recent", "storage", "sites"]).default("recent"),
  disabled: z.enum(["1", "0", ""]).default(""),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const users = admin(requireAdmin, async request => {
  const { disabled, ...page } = filters.parse(Object.fromEntries(new URL(request.url).searchParams));
  const { rows, total } = await listUsersAdmin({ ...page, disabledOnly: disabled === "1" });
  const memberships = new Map<string, { id: string; name: string }[]>(rows.map(row => [row.id, []]));
  if (rows.length) {
    const places = rows.map((_, i) => "$" + (i + 1)).join(",");
    const links = await rbacQuery(`SELECT m.user_id, t.id, t.name FROM tenant_members m
      JOIN tenants t ON m.tenant_id = t.id WHERE m.user_id IN (${places})`, rows.map(row => row.id));
    for (const link of links) memberships.get(String(link.user_id))!.push({ id: String(link.id), name: String(link.name) });
  }
  const { sitesPerUser: sites, bytesPerUser: bytes } = policy.quota;
  const users = rows.map(row => ({ ...profile(row), isAdmin: isAdminUser(row), memberships: memberships.get(row.id) }));
  return { users, total, limit: page.limit, offset: page.offset, quota: { sites, bytes } };
});

const change = z.object({ disabled: z.boolean(), reason: z.string().max(500).optional() });
export const updateUser = admin(requireAdminWrite, async (request, _, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const { disabled, reason } = change.parse(await request.json());
  const update = disabled ? disableUser : enableUser;
  return { user: profile(await adminChange(request, (_q, actor) => update(request, actor, id, reason))) };
});

export const previewKey = admin(requireAdmin, () => previewSecretStatus());
export const rotateKey = admin(requireAdminWrite, async request => {
  const revision = (await request.json())?.revision;
  return typeof revision === "string" && revision.length >= 1 && revision.length <= 100
    ? adminChange(request, (_, actor) => rotatePreviewSecret(revision, actor)) : json({ error: "Current key revision is required" }, 400);
});

const jobs = {
  "purge-deleted": { action: "maintenance.purge_deleted", run: () => purgeDeletedSites() },
  "sweep-uploads": { action: "maintenance.sweep_uploads", run: async () => ({ swept: await sweepExpiredSessions() }) },
  reconcile: { action: "maintenance.reconcile", run: (dryRun = true) => reconcileOrphans({ dryRun }) },
  "expire-anonymous": { action: null, run: (_: boolean | undefined, actor: AdminActor, request: Request) => expireAnonymousSitesJob({ actor, request }) },
  "backfill-text": { action: "maintenance.backfill_text", run: () => maintainContentIndex({ limit: 20, budgetMs: 25_000 }) },
  "prune-audit": { action: "maintenance.prune_audit", run: () => pruneAuditLogsJob() },
} as const;
const task = z.enum(Object.keys(jobs) as (keyof typeof jobs)[]);
const maintenanceInput = z.object({ task, dryRun: z.boolean().optional() }).refine(({ dryRun, task }) => !dryRun || task === "reconcile",
  { path: ["dryRun"], message: "Only reconcile supports dryRun; no maintenance task was executed" });

// Strict, so that a misspelled flag cannot turn a dry run into a deletion.
const reconcileQuery = z.strictObject({ dryRun: z.literal("1", { error: "Use dryRun=1, or leave it out to delete" }).optional() });
export const reconcile = admin(requireAdminWrite, async (request, actor) => {
  const dryRun = !!reconcileQuery.parse(Object.fromEntries(new URL(request.url).searchParams)).dryRun;
  const result = await reconcileOrphans({ dryRun });
  if (!dryRun) await recordAdminAction(request, actor, jobs.reconcile.action, { kind: "system", id: "reconcile" });
  return result;
});

export const maintenance = admin(requireAdminWrite, async request => {
  const { task, dryRun } = maintenanceInput.parse(await request.json());
  const actor = await requireAdminWrite(request); // A job is many transactions. It finishes once it has started.
  const { action, run } = jobs[task];
  const result = await run(dryRun, actor, request);
  // Expiry records its own changes. Only an explicit dry run skips the reconcile audit.
  if (action && !dryRun) await recordAdminAction(request, actor, action, { kind: "system", id: task });
  return { task, result };
});
