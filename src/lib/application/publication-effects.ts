import { capabilityField } from "@/lib/version-capabilities";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { rbacTransaction } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { publicationEffect } from "@/lib/publication-effect-context";
import type { RbacQuery } from "@/lib/rbac-store";
import { OperationError } from "@/lib/publish-operation";
import { previewCardSchema } from "@/lib/site-preview";
import { callApi, type DispatchOptions } from "./api-dispatch";
import { accessLevels } from "./sharing";

export const publicationFile = z.object({ path: z.string().min(1).max(1024), content: z.string(), encoding: z.enum(["utf8", "base64"]).default("utf8") });
export const publicationPreview = z.union([previewCardSchema.partial({ headline: true }), z.enum(["auto", "page"])]);
export const publicationInput = z.strictObject({
  slug: z.string().min(1).max(200).optional(),
  expected_version: z.string().min(1).max(200).optional(),
  html: z.string().optional(),
  files: z.array(publicationFile).min(1).optional(),
  upload_id: z.string().min(1).max(200).optional(),
  title: z.string().min(1).max(500).optional(),
  official: z.boolean().optional(),
  draft: z.boolean().optional(),
  capabilities: capabilityField,
  visibility: accessLevels.optional(),
  tags: z.array(z.string().min(1).max(60)).max(20).optional(),
  description: z.string().refine(text => [...text].length <= 200, "description is longer than 200 characters").optional(),
  preview: publicationPreview.optional(),
});
export type PublicationInput = z.infer<typeof publicationInput>;
export type PublicationEffects = Pick<PublicationInput, "visibility" | "tags" | "description" | "preview"> & { implicitPreview?: boolean };
type Result = Record<string, unknown>;
type Effect = "tags" | "visibility" | "description" | "preview";
type Receipt = Partial<Record<Effect, Result>>;
type Journal = { lease?: string; leaseUntil?: number; receipt?: Receipt };
export type EffectJournal = { operation: string } | { job: string };

function effectRow(journal: EffectJournal) {
  return "operation" in journal
    ? { select: "SELECT result FROM publish_operations WHERE id=$1 AND state='completed'", update: "UPDATE publish_operations SET result=$2 WHERE id=$1 AND state='completed'", id: journal.operation }
    : { select: "SELECT result FROM package_jobs WHERE version_id=$1 AND state='processing'", update: "UPDATE package_jobs SET result=$2 WHERE version_id=$1 AND state='processing'", id: journal.job };
}

async function editJournal<T>(journal: EffectJournal, edit: (journal: Journal) => T, transaction?: RbacQuery): Promise<T> {
  const { select, update, id } = effectRow(journal);
  const run = async (query: RbacQuery) => {
    const [row] = await query(select, [id]);
    if (!row?.result) throw new OperationError("Publication effects are not ready; retry the same request", "operation_in_progress");
    const result = JSON.parse(String(row.result));
    const effects: Journal = result.publicationEffects ?? {};
    const answer = edit(effects);
    await query(update, [id, JSON.stringify({ ...result, publicationEffects: effects })]);
    return answer;
  };
  return transaction ? run(transaction) : rbacTransaction(run);
}

export function pendingPublication(result: Result) {
  return result.status === "queued" || result.status === "processing" || result.status === "failed";
}

export async function writeVisibility(request: Request, slug: string, visibility: NonNullable<PublicationInput["visibility"]>, dispatch?: DispatchOptions) {
  const { visibility: level, access, mainAudience, audienceLabel } = await callApi(request, "visibility_set", { slug, body: { visibility } }, dispatch);
  return { visibility: level, access, mainAudience, audienceLabel };
}

export async function applyPublicationEffects(request: Request, result: Result, effects: PublicationEffects, dispatch?: DispatchOptions, journal?: EffectJournal): Promise<Result> {
  if (typeof result.slug !== "string" || pendingPublication(result)) return result;
  const slug = result.slug;
  const out = { ...result };
  delete out.accessApplied;
  delete out.publicationEffects;
  const names = (["tags", "visibility", "description", "preview"] as const).filter(name => effects[name] !== undefined);
  if (!names.length) return out;
  const lease = randomUUID();
  const receipt = journal ? await editJournal(journal, entry => {
    if ((entry.leaseUntil ?? 0) > Date.now()) throw new OperationError("Publication effects are in progress; retry the same request", "operation_in_progress");
    entry.lease = lease;
    entry.leaseUntil = Date.now() + 60_000;
    return entry.receipt ?? {};
  }) : {};
  try {
    for (const name of names) {
      if (receipt[name]) {
        Object.assign(out, receipt[name]);
        continue;
      }
      const stale = "The artifact has a newer version; this publication's pending change was skipped.";
      if (typeof result.versionId === "string" && (await getSiteBySlug(slug))?.currentVersionId !== result.versionId) {
        if (name !== "preview" || !effects.implicitPreview) out[`${name}Error`] = stale;
        continue;
      }
      try {
        const implicitPreview = name === "preview" && effects.implicitPreview;
        const effect = {
          implicitPreview,
          async check(q: RbacQuery, currentVersionId: string) {
            if (typeof result.versionId === "string" && currentVersionId !== result.versionId) throw Object.assign(new Error(stale), { statusCode: 409 });
            if (journal) await editJournal(journal, entry => {
              if (entry.lease !== lease) throw new OperationError("Publication effects lease expired; retry the same request", "operation_in_progress");
            }, q);
          },
          async record(q: RbacQuery, patch: Result) {
            if (journal && !implicitPreview) await editJournal(journal, entry => {
              if (entry.lease !== lease) throw new OperationError("Publication effects lease expired; retry the same request", "operation_in_progress");
              entry.receipt = { ...entry.receipt, [name]: patch };
            }, q);
          },
        };
        const patch = await publicationEffect.run(effect, async () => {
          switch (name) {
            case "tags":
              return callApi(request, "tags_set", { slug, body: { tags: effects.tags } }, dispatch);
            case "visibility":
              return writeVisibility(request, slug, effects.visibility!, dispatch);
            case "description":
              return callApi(request, "description_set", { slug, body: { description: effects.description } }, dispatch);
            case "preview": {
              const body = effects.preview === "auto" ? { auto: true } : effects.preview === "page" ? { page: true } : { card: effects.preview };
              const { source, revision } = await callApi(request, "preview_set", { slug, body }, dispatch);
              return implicitPreview ? {} : { preview: { source, revision } };
            }
          }
        });
        Object.assign(out, patch);
      } catch (error) {
        if (error instanceof OperationError) throw error;
        if (name === "preview" && effects.implicitPreview) {
          console.error("[publication] auto preview", error);
          continue;
        }
        const saved = typeof result.versionId === "string";
        const guidance = name === "visibility" ? " The content was saved; retry only the visibility change." : name === "preview" ? " The content was saved; retry only the preview change." : "";
        out[`${name}Error`] = saved && guidance ? `${(error as Error).message}.${guidance}` : (error as Error).message;
      }
    }
    return out;
  } finally {
    if (journal) await editJournal(journal, entry => {
      if (entry.lease === lease) {
        delete entry.lease;
        delete entry.leaseUntil;
      }
    });
  }
}
