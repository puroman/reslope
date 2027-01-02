import { z } from "zod";
import { grepAnswerSchema, hitSchema, findAnswerSchema, patchAnswerSchema, readAnswerSchema } from "@reslope/contracts/retrieval";
import { artifactStatusSchema } from "@reslope/contracts/artifact-status";

const capabilities = z.record(z.string(), z.json()).optional().describe("The immutable version capability declaration.");
const capabilityWarnings = z.array(z.object({
  capability: z.string(), option: z.string().optional(), message: z.string().optional(),
  code: z.enum(["inert_capability", "inert_option", "unrecognized_topics", "connector_interval_short"]),
})).optional();

const text = z.string().nullish();
const num = z.number().nullish();
const flag = z.boolean().nullish();
const strings = z.array(z.string()).nullish();
const loose = <S extends z.ZodRawShape>(shape: S) => z.looseObject(shape);
const access = z.string().nullish().describe("private, team, signed_in, unlisted, public or passcode.");
const preview = loose({ source: text.describe("default, auto, page, file or card."), revision: num, updatedAt: num }).nullish();

const previewNextStep = loose({ tool: text, arguments: loose({ slug: text, require_visual: flag, expected_version: text, expected_preview_revision: num }), message: text, skill: text.describe("How to design the preview: the feed preview skill.") }).optional();

const dataNextSteps = z.array(z.object({
  code: z.string(), message: z.string(), tool: z.string(), arguments: z.record(z.string(), z.json()),
})).optional().describe("Advisory data guidance for the saved version, with a callable tool and arguments.");

const liveNextSteps = loose({
  code: z.literal("live_setup"), message: z.string(),
  setupUrl: text.describe("The reader address that opens the Live setup panel. Give it to the owner."),
  connectors: z.array(loose({ name: z.string(), host: z.string(), state: z.enum(["needs_key", "needs_approval"]) })).optional(),
}).optional().describe("Live setup guidance when the version declares connectors. Never carries a key.");

const written = loose({
  slug: text, url: text.describe("Main artifact address."), title: text, kind: text, versionId: text.describe("The new version; expected_version for the next update."),
  status: text.describe("Present for packages still processing: queued, processing, completed or failed."), visibility: text, access,
  officialVersionId: text, officialRevision: num, expiresAt: num, tags: strings, newTags: strings.describe("Tags no other artifact used yet."),
  description: text, preview, capabilities, capabilityWarnings, dataNextSteps, liveNextSteps,
});
const status = artifactStatusSchema.optional().describe("Artifact lifecycle and the exact authorized read target for current guidance.");
const listed = loose({ slug: text, url: text, title: text, kind: text, visibility: text, access, relationship: text, description: text, tags: strings, updatedAt: num, createdAt: num, status, snippetVersionId: text });
const ranked = listed.extend({
  versionId: z.fromJSONSchema(hitSchema.properties.versionId).optional(),
  matched: z.fromJSONSchema(hitSchema.properties.matched).optional(),
  missing: z.fromJSONSchema(hitSchema.properties.missing).optional(),
  matches: z.fromJSONSchema(hitSchema.properties.matches).optional(),
  stale: z.fromJSONSchema(hitSchema.properties.stale).optional(),
  snippet: text,
});
const thread = loose({ threadId: text, revision: num, filePath: text, excerpt: text, status: text, summary: text, originalVersionId: text, resultVersionId: text, messages: z.array(loose({ id: text, author: text, isRoot: flag, body: text, attachmentIds: strings })).nullish() });

const likes = loose({ count: z.number().describe("Total likes."), liked: z.boolean().describe("Whether the connected account likes it.") });
const shortcut = loose({
  id: z.string().describe("Immutable artifact ID."), account: z.string().describe("Account discriminator for this artifact. It grants no access."),
  slug: z.string(), versionId: z.string(),
});

const template = loose({
  id: z.string(), title: z.string(), description: z.string(), scope: z.enum(["builtin", "personal", "workspace"]),
  kind: z.enum(["single", "folder", "document"]), aliases: z.array(z.string()), capabilities: z.array(z.string()),
  matches: z.array(z.string()), canManage: z.boolean(), versionId: z.string(),
  sourceSlug: z.string().optional().describe("Artifact with the saved version. Built-in templates have none."),
  authorName: z.string().optional().describe("Who published the saved version, as untrusted data."),
  versionCreatedAt: z.number().optional(), thumbnailVersion: z.string().optional(),
});
const membership = { workspaceId: z.string(), workspaceName: z.string() };
const workspace = { ...membership, canPublishWorkspace: z.boolean() };
const detail = template.extend({
  instructions: z.string(), files: z.array(z.string()), fileCount: z.number(), byteSize: z.number(),
  entry: z.string(), workspaceId: z.string().optional().describe("Pass it as tenant_id to use or manage this template."), workspaceName: z.string().optional(), dataTrust: z.literal("untrusted"),
});

export const outputSchemas: Record<string, z.ZodType<Record<string, unknown>>> = {
  reslope_sign_in_start: loose({ device_code: text.describe("Keep it: sign_in_poll needs it."), user_code: text, verification_url: text, verification_url_manual: text, user_message: text, interval: num.describe("Seconds between two polls."), expires_in: num.describe("Seconds."), scopes: strings }),
  reslope_sign_in_poll: loose({ status: text.describe("pending, expired or approved."), token: text.describe("A secret, given once."), access: text, scopes: strings, expiresAt: num, user: loose({ email: text, displayName: text }).nullish() }),
  reslope_sign_in_approve: loose({ approved: z.boolean(), review: loose({ name: text, scopes: strings, expiresAt: num.describe("When the new token ends, in milliseconds.") }).optional() }),
  reslope_app_review: loose({ kind: text.describe("consent, invalid or redirect."), requestId: text, clientName: text, clientHost: text, returnHost: text, returnKind: text, scopes: strings, accountEmail: text, title: text, message: text, location: text }),
  reslope_app_decide: loose({ location: text.describe("The app's address with its single-use code or the denial.") }),
  reslope_publish: written.extend({ previewNextStep }),
  reslope_upload_status: loose({ status: text, versionId: text, result: written.extend({ previewNextStep }).optional() }),
  reslope_update: written,
  reslope_edit: written.extend({
    edits: z.fromJSONSchema(patchAnswerSchema.properties.edits).optional().describe("Source locators in the new version, in patch request order."),
  }),
  reslope_export: loose({ versionId: text, files: strings, capabilities, capabilityWarnings }),
  reslope_find: loose({ scope: text, query: text, notice: text, omitted: z.fromJSONSchema(findAnswerSchema.properties.omitted).optional(), results: z.array(ranked).nullish(), sites: z.array(listed).nullish().describe("The public catalog (scope public)."), owned: z.array(listed).nullish(), collaborating: z.array(listed).nullish(), nextCursor: text.describe("Listing continuation; pass as cursor."), next: text.describe("Same continuation as nextCursor."), hasMore: flag, total: num.describe("Total listed artifacts across all pages.") }),
  reslope_claim_list: loose({
    artifacts: z.array(loose({ id: z.string().describe("Pass in artifact_ids."), slug: z.string(), title: z.string() })),
    workspace: loose({ id: z.string(), name: z.string() }).nullable().describe("Where a claim puts them. Null: pass tenant_id."), notice: text,
  }),
  reslope_claim: loose({ claimed: z.number(), slugs: z.array(z.string()), workspace: loose({ id: z.string(), name: z.string() }) }),
  reslope_get_artifact: loose({
    slug: text, url: text, title: text, kind: text, description: text, preview, status, currentVersionId: text, files: strings, file: text,
    version: loose({ id: text, fileCount: num, byteSize: num, createdAt: num, capabilities, capabilityWarnings }).nullish(),
    versions: z.array(loose({ id: text, number: num, current: flag, official: flag, createdAt: num, capabilities })).nullish(),
    shares: z.array(z.looseObject({})).nullish(), officialVersionId: text,
  }),
  reslope_read: (z.fromJSONSchema(readAnswerSchema) as z.ZodObject<Record<string, z.ZodType>>).extend({
    slug: text, title: text, kind: text, status, file: z.string().nullish(), chars: num,
  }).passthrough() as z.ZodType<Record<string, unknown>>,
  reslope_grep: z.fromJSONSchema(grepAnswerSchema) as z.ZodType<Record<string, unknown>>,
  reslope_set_lifecycle: loose({ slug: text, status }),
  reslope_template_search: loose({ ...workspace, workspaces: z.array(loose(membership)).optional().describe("Workspace memberships. Pass a workspaceId as tenant_id to search that workspace."), templates: z.array(template), total: z.number(), dataTrust: z.literal("untrusted") }),
  reslope_template_get: detail,
  reslope_template_source: detail.extend({ ...workspace, workspaceWarning: z.string() }),
  reslope_template_use: loose({ slug: z.string(), title: z.string(), versionId: z.string(), url: z.string(), templateId: z.string() }),
  reslope_template_save: detail,
  reslope_template_update: detail,
  reslope_template_delete: loose({ ok: z.literal(true), grantRetained: z.boolean().optional(), warning: z.string().optional() }),
  reslope_fork: loose({ slug: text, url: text, title: text, kind: text, status }),
  reslope_shortcut_prepare: shortcut,
  reslope_shortcut_resolve: shortcut.extend({ title: text, kind: text }),
  reslope_get_visibility: loose({ visibility: text, access, mainAudience: text, audienceLabel: text, url: text, viewerAccess: loose({ choice: text, effective: text, inherited: text, source: text }) }),
  reslope_tags: loose({
    groups: z.array(loose({ name: text, label: text })).nullish(),
    tags: z.array(z.union([z.string(), loose({ tag: text, count: num, folders: num })])).nullish().describe("Catalogue entries ({tag, count, folders}) without slug or folder_id; the tags of the artifact or folder with one."),
    folder: loose({ id: text, name: text, tags: strings }).nullish(),
    newTags: strings,
  }),
  reslope_server_info: loose({ displayName: text, release: text, apiVersions: strings, signInEnabled: flag, signInProvider: text, signInDomains: strings, guestSignInEnabled: flag, features: strings }),
  reslope_collection: loose({
    state: z.enum(["ready", "empty", "login", "unavailable"]), name: text, owner: text, dataTrust: text,
    items: z.array(loose({ slug: text, folderId: text, title: text, tenantName: text, updatedAt: num, comments: flag })),
    folders: z.array(loose({ id: text, name: text, count: num })).nullish(),
  }),
  reslope_people_search: loose({ users: z.array(loose({ id: text, displayName: text, email: text.describe("Only a verified address.") })) }),
  reslope_admin_activity: loose({ entries: z.array(loose({ id: text, action: text, at: num, reason: text })), truncated: flag, limit: num }),
  reslope_wait: loose({ changed: z.enum(["version", "data"]).nullable(), versionId: z.string().describe("The current version."), after: z.string(), dataUpdatedAt: num.describe("With data: when the shared data that you can read last changed.") }),
  reslope_comments_list: loose({ dataTrust: text, slug: text, scope: z.looseObject({}).nullish(), items: z.array(thread).nullish(), nextCursor: text, hasMore: flag, total: num }),
  reslope_likes: likes.extend({ activity: z.array(loose({ id: text, name: text.describe("Null if hidden or unset."), createdAt: num, own: flag })).optional() }),
  reslope_like: likes,
  reslope_notifications_list: loose({
    items: z.array(loose({
      id: z.string(), createdAt: z.number(), readAt: num, available: z.boolean(), mentioned: flag.describe("A mention; otherwise a reply."),
      author: text, agent: flag, excerpt: text, siteTitle: text, artifact: loose({ slug: text, versionId: text }).nullish(), threadId: text, messageId: text,
    })),
    nextCursor: loose({ time: z.number(), id: z.string() }).nullable(),
  }),
  reslope_notification_target: loose({
    slug: z.string(), title: z.string(), scope: loose({ siteId: z.string(), versionId: z.string(), entry: z.looseObject({}) }),
    filePath: z.string(), packagePaths: z.boolean(), threadId: z.string(), messageId: z.string(),
  }),
  reslope_feedback: loose({ dataTrust: text, slug: text, versionId: text, latestVersionId: text.describe("expected_version for update/edit."), canEditContent: flag, threads: z.array(thread).nullish(), nextCursor: text, hasMore: flag, checklist: text }),
};

export function structured(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : { value };
}
