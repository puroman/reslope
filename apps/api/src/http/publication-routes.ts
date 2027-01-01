import * as templates from "@/lib/application/template-library";
import * as discussion from "@/lib/application/discussions/routes";
import { Hono, type Context } from "hono";
import { POST as publish } from "@/lib/application/publication";
import * as collection from "@/lib/application/site-collection";
import * as site from "@/lib/application/site";
import { streamSiteVersions } from "@/lib/application/site-version-events";
import * as versions from "@/lib/application/versions";
import * as permissions from "@/lib/application/site-permissions";
import * as edit from "@/lib/application/edit";
import * as tags from "@/lib/application/labels";
import * as description from "@/lib/application/site-description";
import * as preview from "@/lib/application/site-preview";
import * as previewAddress from "@/lib/application/preview-address";
import { launch } from "@/lib/application/launch";
import * as sharing from "@/lib/application/sharing";
import * as operation from "@/lib/application/operation-status";
import * as uploadJobs from "@/lib/application/upload-jobs";
import * as uploadRetry from "@/lib/application/upload-retry";

import * as exportSite from "@/lib/application/export";
import * as artifactData from "@/lib/application/artifact-data";
import * as connectors from "@/lib/application/site-connectors";
import { linearCallbackPath } from "@/lib/linear-oauth";
import { googleDocsCallbackPath } from "@/lib/google-docs-oauth";
import * as download from "@/lib/application/download";
import * as fork from "@/lib/application/fork";
import * as rollback from "@/lib/application/rollback";
import * as official from "@/lib/application/official";
import * as lifecycle from "@/lib/application/artifact-lifecycle";
import * as mainSharing from "@/lib/application/main-sharing";
import * as mainPasscodeUnlock from "@/lib/application/main-passcode-unlock";
import * as commentSettings from "@/lib/application/comment-settings";
import * as siteViews from "@/lib/application/site-views";
import * as siteOwnership from "@/lib/application/site-ownership";
import * as siteAdminActivity from "@/lib/application/site-admin-activity";
import * as shareGrants from "@/lib/application/share-grants";
import * as userSearch from "@/lib/application/user-search";
import * as shares from "@/lib/application/shares";
import * as shareItem from "@/lib/application/share-item";
import * as read from "@/lib/application/site-text";
import * as grep from "@/lib/application/find-in-files";
import * as search from "@/lib/application/find";
import * as tagCatalog from "@/lib/application/tags";
import * as result from "@/lib/application/comment-result";

import * as subscription from "@/lib/application/discussions/subscription";
import * as likes from "@/lib/application/discussions/likes";

type Adapter = (c: Context) => Promise<Response>;
type Methods = Partial<Record<"GET" | "POST" | "PUT" | "DELETE" | "PATCH", Adapter>>;
type SiteHandler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;

type ThreadHandler = (request: Request, context: { params: Promise<{ slug: string; threadId: string }> }) => Promise<Response>;

type ShareHandler = (request: Request, context: { params: Promise<{ slug: string; shareId: string }> }) => Promise<Response>;

function byShare(handle: ShareHandler): Adapter {
  return c => handle(c.req.raw, { params: Promise.resolve({ slug: c.req.param().slug, shareId: c.req.param().shareId }) });
}

function byThread(handle: ThreadHandler): Adapter {
  return c => handle(c.req.raw, { params: Promise.resolve({ slug: c.req.param().slug, threadId: c.req.param().threadId }) });
}

function byAttachment(handle: (request: Request, context: { params: Promise<{ slug: string; id: string }> }) => Promise<Response>): Adapter {
  return c => handle(c.req.raw, { params: Promise.resolve({ slug: c.req.param().slug, id: c.req.param().id }) });
}

function byMessage(handle: (request: Request, context: { params: Promise<{ slug: string; threadId: string; messageId: string }> }) => Promise<Response>): Adapter {
  return c => handle(c.req.raw, { params: Promise.resolve({ slug: c.req.param().slug, threadId: c.req.param().threadId, messageId: c.req.param().messageId }) });
}

function byTemplate(handle: SiteHandler): Adapter {
  return c => handle(c.req.raw, { params: Promise.resolve({ slug: c.req.param().id }) });
}

function bySlug(handle: SiteHandler): Adapter {
  return c => handle(c.req.raw, { params: Promise.resolve({ slug: c.req.param().slug }) });
}

export function publicationRoutes(shutdown: AbortSignal) {
  const app = new Hono();
  const item = "/api/v1/artifacts/:slug";
  const data = item + "/data";
  const live = item + "/connectors";
  const comment = item + "/comments/:threadId";
  const routes: Record<string, Methods> = {
    "/api/v1/publications": { POST: c => publish(c.req.raw) },
    "/api/v1/artifacts": { GET: c => collection.GET(c.req.raw), POST: c => collection.POST(c.req.raw) },
    [item]: { GET: bySlug(site.GET), PATCH: bySlug(site.PATCH), DELETE: bySlug(site.DELETE) },
    [`${item}/ownership`]: { POST: bySlug(siteOwnership.POST), DELETE: bySlug(siteOwnership.DELETE) },
    [`${item}/admin-activity`]: { GET: bySlug(siteAdminActivity.GET) },
    [`${item}/export`]: { GET: bySlug(exportSite.GET) },
    [live]: { GET: c => connectors.status(c.req.raw, c.req.param().slug) },
    [live + "/:name/secret"]: {
      PUT: c => connectors.putSecret(c.req.raw, c.req.param().slug, c.req.param().name),
      DELETE: c => connectors.deleteSecret(c.req.raw, c.req.param().slug, c.req.param().name),
    },
    [live + "/:name/approve"]: { POST: c => connectors.approve(c.req.raw, c.req.param().slug, c.req.param().name) },
    [live + "/:name/google"]: { POST: c => connectors.startGoogle(c.req.raw, c.req.param().slug, c.req.param().name) },
    [live + "/:name/linear"]: { POST: c => connectors.startLinear(c.req.raw, c.req.param().slug, c.req.param().name) },
    [linearCallbackPath]: { GET: c => connectors.finishLinear(c.req.raw) },
    [googleDocsCallbackPath]: { GET: c => connectors.finishGoogle(c.req.raw) },
    [live + "/:name/run"]: { POST: c => connectors.runNow(c.req.raw, c.req.param().slug, c.req.param().name) },
    [item + "/actions"]: { GET: bySlug(artifactData.listActions) },
    [item + "/actions/run"]: { POST: bySlug(artifactData.runAction) },
    [data]: { GET: bySlug(artifactData.describe) },
    [data + "/freshness"]: { GET: bySlug(artifactData.freshness) },
    [data + "/read"]: { POST: bySlug(artifactData.read) },
    [data + "/runtime/publish"]: { POST: bySlug(artifactData.runtimePublish) },
    [data + "/runtime"]: { POST: bySlug(artifactData.runtime) },
    [data + "/personal"]: { POST: bySlug(artifactData.personal) },
    [data + "/write"]: { POST: bySlug(artifactData.write) },
    [data + "/export"]: { GET: bySlug(artifactData.exportData) },
    [data + "/snapshots"]: { GET: bySlug(artifactData.snapshots) },
    [data + "/restore"]: { POST: bySlug(artifactData.restore) },
    [`${item}/download`]: { GET: bySlug(download.GET) },
    [`${item}/fork`]: { GET: bySlug(fork.GET), POST: bySlug(fork.POST), PATCH: bySlug(fork.PATCH) },
    [`${item}/rollback`]: { POST: bySlug(rollback.POST) },
    [`${item}/official`]: { GET: bySlug(official.GET), PUT: bySlug(official.PUT), DELETE: bySlug(official.DELETE) },
    [`${item}/lifecycle`]: { PUT: bySlug(lifecycle.PUT) },
    [`${item}/text`]: { GET: bySlug(read.GET) },
    [`${item}/grep`]: { GET: bySlug(grep.GET) },
    [`${item}/shares`]: { GET: bySlug(shares.GET), POST: bySlug(shares.POST) },
    [`${item}/shares/:shareId`]: { PATCH: byShare(shareItem.PATCH), DELETE: byShare(shareItem.DELETE) },
    [`${item}/shares/:shareId/grants`]: { POST: byShare(shareGrants.POST), DELETE: byShare(shareGrants.DELETE) },
    [`${item}/main-sharing`]: { GET: bySlug(mainSharing.GET), PUT: bySlug(mainSharing.PUT) },
    [`${item}/main-sharing/unlock`]: { POST: bySlug(mainPasscodeUnlock.POST) },
    [`${item}/comment-settings`]: { GET: bySlug(commentSettings.GET), PATCH: bySlug(commentSettings.PATCH) },
    [`${item}/views`]: { GET: bySlug(siteViews.GET) },
    "/api/v1/users/search": { GET: c => userSearch.GET(c.req.raw) },
    "/api/v1/templates": { GET: c => templates.search(c.req.raw), POST: c => templates.create(c.req.raw) },
    "/api/v1/templates/source/:slug": { GET: bySlug(templates.review) },
    "/api/v1/templates/:id": { GET: byTemplate(templates.get), PATCH: byTemplate(templates.update), DELETE: byTemplate(templates.remove) },
    "/api/v1/templates/:id/use": { POST: byTemplate(templates.copy) },
    "/api/v1/search": { GET: c => search.GET(c.req.raw) },
    "/api/v1/tags": { GET: c => tagCatalog.GET(c.req.raw) },
    [`${item}/comments/agent-list`]: { GET: bySlug(discussion.agentList.GET) },
    [`${item}/comments`]: { GET: bySlug(discussion.threads.GET), POST: bySlug(discussion.threads.POST) },
    [`${item}/comments/aggregate`]: { GET: bySlug(discussion.aggregate.GET) },
    [`${item}/comments/overview`]: { GET: bySlug(discussion.overview.GET) },
    [`${item}/comments/options`]: { GET: bySlug(discussion.options.GET) },
    [`${item}/comments/permissions`]: { GET: bySlug(discussion.permissions.GET) },
    [`${item}/comments/unread`]: { GET: bySlug(discussion.unread.GET), POST: bySlug(discussion.unread.POST) },
    [`${item}/comments/mentions`]: { GET: bySlug(discussion.mentions.GET) },
    [`${item}/comments/attachments`]: { POST: bySlug(discussion.attachments.POST) },
    [`${item}/comments/attachments/:id`]: { GET: byAttachment(discussion.attachment.GET), DELETE: byAttachment(discussion.attachment.DELETE) },
    [`${item}/comments/:threadId/status`]: { PATCH: byThread(discussion.status.PATCH) },
    [`${item}/comments/:threadId/subscription`]: { GET: byThread(subscription.GET), POST: byThread(subscription.POST) },
    [`${item}/comments/:threadId/messages/:messageId`]: { PATCH: byMessage(discussion.message.PATCH), DELETE: byMessage(discussion.message.DELETE) },
    [`${item}/comments/:threadId/messages/:messageId/reactions`]: { PUT: byMessage(discussion.reactions.PUT) },
    [`${item}/likes`]: { GET: bySlug(likes.GET), PUT: bySlug(likes.PUT) },
    [comment]: { GET: byThread(discussion.thread.GET) },
    [`${comment}/agent-context`]: { GET: byThread(discussion.context.GET) },
    [`${comment}/messages`]: { GET: byThread(discussion.messages.GET), POST: byThread(discussion.messages.POST) },
    [`${comment}/result`]: { GET: byThread(result.GET), PATCH: byThread(result.PATCH) },
    [`${item}/events`]: { GET: bySlug((request, context) => streamSiteVersions(request, context, shutdown)) },
    [`${item}/versions`]: { GET: bySlug(versions.GET), POST: bySlug(versions.POST) },
    [`${item}/permissions`]: { GET: bySlug(permissions.GET), POST: bySlug(permissions.POST) },
    [`${item}/edit`]: { POST: bySlug(edit.POST) },
    [`${item}/tags`]: { GET: bySlug(tags.GET), PUT: bySlug(tags.PUT) },
    [`${item}/description`]: { GET: bySlug(description.GET), PUT: bySlug(description.PUT) },
    [`${item}/preview`]: { GET: bySlug(preview.GET), PUT: bySlug(preview.PUT), DELETE: bySlug(preview.DELETE) },
    [`${item}/preview-address`]: { GET: bySlug(previewAddress.GET) },
    [`${item}/launch`]: { GET: c => launch(c.req.raw, { slug: c.req.param().slug }) },
    "/api/v1/launch/:id/:account": { GET: c => launch(c.req.raw, { id: c.req.param().id, account: c.req.param().account }) },
    [`${item}/sharing`]: { GET: bySlug(sharing.GET), PUT: bySlug(sharing.PUT) },
    "/api/v1/operations/:key": { GET: c => operation.GET(c.req.raw, { params: Promise.resolve({ key: c.req.param().key }) }) },
    "/api/v1/uploads/jobs": { GET: c => uploadJobs.GET(c.req.raw) },
    "/api/v1/uploads/:versionId/retry": { POST: c => uploadRetry.POST(c.req.raw, {
      params: Promise.resolve({ versionId: c.req.param().versionId }),
    }) },
  };
  for (const [path, methods] of Object.entries(routes)) {
    for (const [method, handle] of Object.entries(methods)) {
      app.on(method, path, async c => {
        const response = await handle(c);
        if (!(path === "/api/v1/artifacts" && method === "GET") && !([item + "/download", item + "/export", item + "/events"].includes(path) && response.headers.has("cache-control"))) {
          response.headers.set("cache-control", "private, no-store");
        }
        return response;
      });
    }
    const allow = [...Object.keys(methods), ...(methods.GET ? ["HEAD"] : []), "OPTIONS"].sort().join(", ");
    app.options(path, () => new Response(null, { status: 204, headers: { allow } }));
    app.all(path, () => new Response(null, { status: 405, headers: { allow } }));
  }
  return app;
}
