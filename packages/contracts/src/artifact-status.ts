import { z } from "zod";

export const lifecycleStateSchema = z.enum(["active", "retired", "superseded"]);
export const lifecycleReasonSchema = z.string().trim().max(300);
const replacement = z.object({ slug: z.string(), title: z.string(), url: z.string() });
const revision = z.number().int().nonnegative();

export const lifecycleChangeSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("active"), expectedRevision: revision, draft: z.boolean().optional() }),
  z.strictObject({ state: z.literal("retired"), expectedRevision: revision, reason: lifecycleReasonSchema.optional() }),
  z.strictObject({ state: z.literal("superseded"), expectedRevision: revision, reason: lifecycleReasonSchema.optional(), replacementSlug: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/) }),
]);

export const artifactStatusSchema = z.object({
  lifecycle: z.object({ state: lifecycleStateSchema, reason: lifecycleReasonSchema.optional(), replacement: replacement.optional() }),
  official: z.object({ versionId: z.string(), number: z.number().int().positive() }).nullable(),
  selected: z.object({ versionId: z.string(), role: z.enum(["official", "latest", "other"]), number: z.number().int().positive().optional() }).optional(),
  recommended: z.object({ slug: z.string(), versionId: z.string(), basis: z.enum(["official", "latest", "replacement"]) }).nullable(),
  draft: z.boolean().optional(),
  revision: revision.optional(),
});

export type LifecycleState = z.infer<typeof lifecycleStateSchema>;
export type LifecycleChange = z.infer<typeof lifecycleChangeSchema>;
export type ArtifactStatus = z.infer<typeof artifactStatusSchema>;
