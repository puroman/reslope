import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { anonIdFromRequest } from "@/lib/anon";
import { backgroundSession, backgroundPasscode, backgroundShare, bindBackgroundSession, bindBackgroundPasscode, bindBackgroundShare } from "@/lib/background-session";
import { requestCookies } from "@/lib/http";
import { managementReasonHeaders } from "@/lib/management-reason";
import { requestBase } from "@/lib/public-base";
import { ANALYTICS_CLIENT_HEADER } from "@/lib/product-analytics";

type Arguments = {
  slug?: string; versionId?: string; file?: string; shareId?: string; threadId?: string; messageId?: string; key?: string; name?: string; token?: string; account?: string;
  query?: Record<string, string | string[]>; raw?: BodyInit; body?: unknown;
  /** Why an administrator looks at or changes somebody else's artifact. */
  reason?: string;
};
/** `proof` also sends the anonymous cookie, and no other cookie: beside the credential, or in its place. */
export type DispatchOptions = { http?: boolean; proof?: "beside" | "instead"; observe?: (response: Response) => void };
export type Operation = keyof ReturnType<typeof routes>;

function routes({ slug, versionId, file, threadId, messageId, shareId, key, name, token, account }: Required<Omit<Arguments, "query" | "raw" | "body" | "reason">>) {
  const templates = "/api/v1/templates", template = templates + "/" + encodeURIComponent(slug);
  const item = "/api/v1/artifacts/" + encodeURIComponent(slug);
  const admin = "/api/v1/admin", managed = `${admin}/artifacts/${encodeURIComponent(slug)}`;
  const managedLink = `${managed}/shares/${encodeURIComponent(shareId)}`, role = `${managed}/bindings/${encodeURIComponent(key)}`;
  const thread = item + "/comments/" + encodeURIComponent(threadId);
  const workspace = "/api/v1/workspaces/" + encodeURIComponent(key);
  const message = thread + "/messages/" + encodeURIComponent(messageId);
  const link = `${item}/shares/${encodeURIComponent(shareId)}`, shared = "/api/v1/shares/" + encodeURIComponent(token);
  const connector = `${item}/connectors/${encodeURIComponent(name)}`;
  return {
    share_revoke: async () => ["DELETE", link, (await import("./share-item")).DELETE] as const,
    share_update: async () => ["PATCH", link, (await import("./share-item")).PATCH] as const,
    share_invite: async () => ["POST", `${link}/grants`, (await import("./share-grants")).POST] as const,
    share_uninvite: async () => ["DELETE", `${link}/grants`, (await import("./share-grants")).DELETE] as const,
    share_open: async () => ["GET", shared, (await import("./share-reader")).GET] as const,
    share_unlock: async () => ["POST", `${shared}/unlock`, (await import("./share-unlock")).POST] as const,
    app_join: async () => ["POST", `${shared}/join`, (await import("./app-access")).joinApp] as const,
    app_invite: async () => ["POST", `${item}/app-access`, (await import("./app-access")).changeAppAccess] as const,
    app_end: async () => ["DELETE", `${item}/app-access`, (await import("./app-access")).changeAppAccess] as const,
    main_sharing: async () => ["GET", `${item}/main-sharing`, (await import("./main-sharing")).GET] as const,
    main_sharing_set: async () => ["PUT", `${item}/main-sharing`, (await import("./main-sharing")).PUT] as const,
    main_unlock: async () => ["POST", `${item}/main-sharing/unlock`, (await import("./main-passcode-unlock")).POST] as const,
    comment_settings: async () => ["GET", `${item}/comment-settings`, (await import("./comment-settings")).GET] as const,
    comment_settings_set: async () => ["PATCH", `${item}/comment-settings`, (await import("./comment-settings")).PATCH] as const,
    views: async () => ["GET", `${item}/views`, (await import("./site-views")).GET] as const,
    visibility: async () => ["GET", `${item}/sharing`, (await import("./sharing")).GET] as const,
    visibility_set: async () => ["PUT", `${item}/sharing`, (await import("./sharing")).PUT] as const,
    role_bindings: async () => ["GET", "/api/v1/authorization/bindings", (await import("./account/bindings")).GET] as const,
    role_give: async () => ["POST", "/api/v1/authorization/bindings", (await import("./account/bindings")).POST] as const,
    role_change: async () => ["PATCH", `/api/v1/authorization/bindings/${encodeURIComponent(key)}`, (await import("./account/bindings")).PATCH] as const,
    role_remove: async () => ["DELETE", `/api/v1/authorization/bindings/${encodeURIComponent(key)}`, (await import("./account/bindings")).DELETE] as const,
    role_effective: async () => ["GET", "/api/v1/authorization/effective", (await import("./account/authorization-effective")).GET] as const,
    role_resources: async () => ["GET", "/api/v1/authorization/resources", (await import("./account/authorization-resources")).GET] as const,
    role_choices: async () => ["GET", "/api/v1/authorization/roles", (await import("./account/authorization-roles")).GET] as const,
    role_subjects: async () => ["GET", "/api/v1/authorization/subjects", (await import("./account/authorization-subjects")).GET] as const,
    public_list: async () => ["GET", "/api/v1/artifacts", (await import("./site-collection")).GET] as const,
    anonymous_feed: async () => ["GET", "/api/v1/anonymous-feed", (await import("./anonymous-feed")).GET] as const,
    claim_list: async () => ["GET", "/api/v1/me/adopt", (await import("./identity/adopt")).GET] as const,
    claim: async () => ["POST", "/api/v1/me/adopt", (await import("./identity/adopt")).POST] as const,
    claim_workspaces: async () => ["GET", "/api/v1/me/sharing/preferences", (await import("./account/sharing-preferences")).GET] as const,
    folders: async () => ["GET", "/api/v1/me/folders", (await import("./account/filing")).GET] as const,
    folder_update: async () => ["PATCH", `/api/v1/me/folders/${encodeURIComponent(key)}`, (await import("./account/filing")).PATCH] as const,
    notifications: async () => ["GET", "/api/v1/notifications", (await import("./account/notifications")).GET] as const,
    notifications_mark_read: async () => ["POST", "/api/v1/notifications", (await import("./account/notifications")).POST] as const,
    notification_target: async () => ["GET", `/api/v1/notifications/${encodeURIComponent(key)}`, (await import("./account/notifications")).readTarget] as const,
    folder_create: async () => ["POST", "/api/v1/me/folders", (await import("./account/filing")).POST] as const,
    folder_delete: async () => ["DELETE", `/api/v1/me/folders/${encodeURIComponent(key)}`, (await import("./account/filing")).DELETE] as const,
    folder_import: async () => ["POST", "/api/v1/me/folders/import", (await import("./account/folder-import")).POST] as const,
    move: async () => ["PUT", "/api/v1/me/folders/assignments", (await import("./account/filing")).PUT] as const,
    pins: async () => ["GET", "/api/v1/me/pins", (await import("./account/pins")).GET] as const,
    pins_add: async () => ["POST", "/api/v1/me/pins", (await import("./account/pins")).POST] as const,
    pin: async () => ["PUT", `/api/v1/me/pins/${encodeURIComponent(slug)}`, (await import("./account/pins")).PUT] as const,
    unpin: async () => ["DELETE", `/api/v1/me/pins/${encodeURIComponent(slug)}`, (await import("./account/pins")).DELETE] as const,
    shortcut_prepare: async () => ["GET", `${item}/launch`, async (request: Request) => (await import("./launch")).launch(request, { slug })] as const,
    shortcut_resolve: async () => ["GET", `/api/v1/launch/${encodeURIComponent(key)}/${encodeURIComponent(account)}`, async (request: Request) => (await import("./launch")).launch(request, { id: key, account })] as const,
    sharing_defaults: async () => ["GET", "/api/v1/me/sharing/preferences", (await import("./account/sharing-preferences")).GET] as const,
    sharing_defaults_set: async () => ["PUT", "/api/v1/me/sharing/preferences", (await import("./account/sharing-preferences")).PUT] as const,
    sharing_summary: async () => ["GET", "/api/v1/me/sharing/summary", (await import("./account/sharing-summary")).GET] as const,
    sharing_scope: async () => ["GET", "/api/v1/me/sharing/scopes", (await import("./account/sharing-scopes")).GET] as const,
    sharing_scope_set: async () => ["POST", "/api/v1/me/sharing/scopes", (await import("./account/sharing-scopes")).POST] as const,
    sharing_batch: async () => ["POST", "/api/v1/me/sharing/batch", (await import("./account/sharing-batch")).POST] as const,
    sharing_move: async () => ["POST", "/api/v1/me/sharing/move", (await import("./account/sharing-move")).POST] as const,
    comments_list: async () => ["GET", `${item}/comments/agent-list`, (await import("./discussions/routes")).agentList.GET] as const,
    comment_read: async () => ["GET", thread, (await import("./discussions/routes")).thread.GET] as const,
    comment_messages: async () => ["GET", `${thread}/messages`, (await import("./discussions/routes")).messages.GET] as const,
    comment_result: async () => ["PATCH", `${thread}/result`, (await import("./comment-result")).PATCH] as const,
    comment_status: async () => ["PATCH", `${thread}/status`, (await import("./discussions/routes")).status.PATCH] as const,
    comment_reply: async () => ["POST", `${thread}/messages`, (await import("./discussions/routes")).messages.POST] as const,
    comment_context: async () => ["GET", `${thread}/agent-context`, (await import("./discussions/routes")).context.GET] as const,
    likes: async () => ["GET", `${item}/likes`, (await import("./discussions/likes")).GET] as const,
    like: async () => ["PUT", `${item}/likes`, (await import("./discussions/likes")).PUT] as const,
    comment_add: async () => ["POST", `${item}/comments`, (await import("./discussions/routes")).threads.POST] as const,
    comment_edit: async () => ["PATCH", message, (await import("./discussions/routes")).message.PATCH] as const,
    comment_delete: async () => ["DELETE", message, (await import("./discussions/routes")).message.DELETE] as const,
    comment_react: async () => ["PUT", `${message}/reactions`, (await import("./discussions/routes")).reactions.PUT] as const,
    comment_following: async () => ["GET", `${thread}/subscription`, (await import("./discussions/subscription")).GET] as const,
    comment_follow: async () => ["POST", `${thread}/subscription`, (await import("./discussions/subscription")).POST] as const,
    comment_result_options: async () => ["GET", `${thread}/result`, (await import("./comment-result")).GET] as const,
    comment_people: async () => ["GET", `${item}/comments/mentions`, (await import("./discussions/routes")).mentions.GET] as const,
    comment_permissions: async () => ["GET", `${item}/comments/permissions`, (await import("./discussions/routes")).permissions.GET] as const,
    comment_image_add: async () => ["POST", `${item}/comments/attachments`, (await import("./discussions/routes")).attachments.POST] as const,
    comment_image_discard: async () => ["DELETE", `${item}/comments/attachments/${encodeURIComponent(key)}`, (await import("./discussions/routes")).attachment.DELETE] as const,
    comments_overview: async () => ["GET", `${item}/comments/overview`, (await import("./discussions/routes")).overview.GET] as const,
    comments_filters: async () => ["GET", `${item}/comments/options`, (await import("./discussions/routes")).options.GET] as const,
    comments_unread: async () => ["GET", `${item}/comments/unread`, (await import("./discussions/routes")).unread.GET] as const,
    comments_mark_read: async () => ["POST", `${item}/comments/unread`, (await import("./discussions/routes")).unread.POST] as const,
    operation_status: async () => ["GET", `/api/v1/operations/${encodeURIComponent(key)}`, (await import("./operation-status")).GET] as const,
    upload_retry: async () => ["POST", `/api/v1/uploads/${encodeURIComponent(versionId)}/retry`, (await import("./upload-retry")).POST] as const,
    upload_status: async () => ["GET", `/api/v1/uploads/${encodeURIComponent(versionId)}`, (await import("./upload-status")).GET] as const,
    official: async () => ["GET", `${item}/official`, (await import("./official")).GET] as const,
    official_set: async () => ["PUT", `${item}/official`, (await import("./official")).PUT] as const,
    official_clear: async () => ["DELETE", `${item}/official`, (await import("./official")).DELETE] as const,
    lifecycle_set: async () => ["PUT", `${item}/lifecycle`, (await import("./artifact-lifecycle")).PUT] as const,
    publish: async () => ["POST", "/api/v1/artifacts", (await import("./site-collection")).POST] as const,
    get: async () => ["GET", item, (await import("./site")).GET] as const,
    rename: async () => ["PATCH", item, (await import("./site")).PATCH] as const,
    delete: async () => ["DELETE", item, (await import("./site")).DELETE] as const,
    versions: async () => ["GET", `${item}/versions`, (await import("./versions")).GET] as const,
    update: async () => ["POST", `${item}/versions`, (await import("./versions")).POST] as const,
    edit: async () => ["POST", `${item}/edit`, (await import("./edit")).POST] as const,
    fork: async () => ["POST", `${item}/fork`, (await import("./fork")).POST] as const,
    fork_options: async () => ["GET", `${item}/fork`, (await import("./fork")).GET] as const,
    data_copy_set: async () => ["PATCH", `${item}/fork`, (await import("./fork")).PATCH] as const,
    ownership_transfer: async () => ["POST", `${item}/ownership`, (await import("./site-ownership")).POST] as const,
    rollback: async () => ["POST", `${item}/rollback`, (await import("./rollback")).POST] as const,
    share: async () => ["POST", `${item}/shares`, (await import("./shares")).POST] as const,
    shares: async () => ["GET", `${item}/shares`, (await import("./shares")).GET] as const,
    tags: async () => ["GET", "/api/v1/tags", (await import("./tags")).GET] as const,
    site_tags: async () => ["GET", `${item}/tags`, (await import("./labels")).GET] as const,
    tags_set: async () => ["PUT", `${item}/tags`, (await import("./labels")).PUT] as const,
    description_get: async () => ["GET", `${item}/description`, (await import("./site-description")).GET] as const,
    description_set: async () => ["PUT", `${item}/description`, (await import("./site-description")).PUT] as const,
    preview_get: async () => ["GET", `${item}/preview`, (await import("./site-preview")).GET] as const,
    preview_set: async () => ["PUT", `${item}/preview`, (await import("./site-preview")).PUT] as const,
    preview_clear: async () => ["DELETE", `${item}/preview`, (await import("./site-preview")).DELETE] as const,
    preview_address: async () => ["GET", `${item}/preview-address`, (await import("./preview-address")).GET] as const,
    template_list: async () => ["GET", templates, (await import("./template-library")).search] as const,
    template_source: async () => ["GET", templates + "/source/" + encodeURIComponent(slug), (await import("./template-library")).review] as const,
    template_get: async () => ["GET", template, (await import("./template-library")).get] as const,
    template_save: async () => ["POST", templates, (await import("./template-library")).create] as const,
    template_use: async () => ["POST", template + "/use", (await import("./template-library")).copy] as const,
    template_update: async () => ["PATCH", template, (await import("./template-library")).update] as const,
    template_delete: async () => ["DELETE", template, (await import("./template-library")).remove] as const,
    search: async () => ["GET", "/api/v1/search", (await import("./find")).GET] as const,
    read: async () => ["GET", `${item}/text`, (await import("./site-text")).GET] as const,
    list: async () => ["GET", "/api/v1/me/artifacts", (await import("./account/inventory")).GET] as const,
    instance: async () => ["GET", "/api/v1/instance", (await import("./instance")).readInstance] as const,
    collection: async () => ["GET", `/api/v1/collections/${encodeURIComponent(token)}`, (await import("./collection-reader")).GET] as const,
    people: async () => ["GET", "/api/v1/users/search", (await import("./user-search")).GET] as const,
    admin_activity: async () => ["GET", `${item}/admin-activity`, (await import("./site-admin-activity")).GET] as const,
    data_freshness: async () => ["GET", `${item}/data/freshness`, (await import("./artifact-data")).freshness] as const,
    whoami: async () => ["GET", "/api/v1/auth/me", (await import("./identity")).forTools] as const,
    sign_in_start: async () => ["POST", "/api/v1/device/start", (await import("./identity/linked-accounts")).deviceStart] as const,
    sign_in_poll: async () => ["POST", "/api/v1/device/poll", (await import("./identity/linked-accounts")).devicePoll] as const,
    sign_in_approve: async () => ["POST", "/api/v1/device/approve", (await import("./identity/linked-accounts")).deviceApprove] as const,
    app_review: async () => ["GET", "/api/v1/oauth/authorize", (await import("./identity/consent")).authorize] as const,
    app_decide: async () => ["POST", "/oauth/decision", (await import("./identity/consent")).decide] as const,
    tokens: async () => ["GET", "/api/v1/me/tokens", (await import("./identity/tokens")).GET] as const,
    token_create: async () => ["POST", "/api/v1/me/tokens", (await import("./identity/tokens")).POST] as const,
    token_revoke: async () => ["DELETE", `/api/v1/me/tokens/${encodeURIComponent(key)}`, (await import("./identity/tokens")).DELETE] as const,
    sign_out: async () => ["DELETE", "/api/v1/me/tokens/current", (await import("./identity/tokens")).endCurrent] as const,
    connected_apps: async () => ["GET", "/api/v1/me/connections", (await import("./identity/linked-accounts")).listConnections] as const,
    disconnect_app: async () => ["DELETE", `/api/v1/me/connections/${encodeURIComponent(key)}`, (await import("./identity/linked-accounts")).disconnect] as const,
    grep: async () => ["GET", `${item}/grep`, (await import("./find-in-files")).GET] as const,
    connector_status: async () => ["GET", `${item}/connectors?view=status`, async (request: Request) => (await import("./site-connectors")).status(request, slug)] as const,
    connector_run: async () => ["POST", `${connector}/run`, async (request: Request) => (await import("./site-connectors")).runNow(request, slug, name)] as const,
    connector_declarations: async () => ["GET", `${item}/connectors`, async (request: Request) => (await import("./site-connectors")).status(request, slug)] as const,
    connector_set_key: async () => ["PUT", `${connector}/secret`, async (request: Request) => (await import("./site-connectors")).putSecret(request, slug, name)] as const,
    connector_disconnect: async () => ["DELETE", `${connector}/secret`, async (request: Request) => (await import("./site-connectors")).deleteSecret(request, slug, name)] as const,
    connector_approve: async () => ["POST", `${connector}/approve`, async (request: Request) => (await import("./site-connectors")).approve(request, slug, name)] as const,
    connector_google: async () => ["POST", `${connector}/google`, async (request: Request) => (await import("./site-connectors")).startGoogle(request, slug, name)] as const,
    connector_linear: async () => ["POST", `${connector}/linear`, async (request: Request) => (await import("./site-connectors")).startLinear(request, slug, name)] as const,
    actions_list: async () => ["GET", `${item}/actions`, (await import("./artifact-data")).listActions] as const,
    action_run: async () => ["POST", `${item}/actions/run`, (await import("./artifact-data")).runAction] as const,
    data_describe: async () => ["GET", `${item}/data`, (await import("./artifact-data")).describe] as const,
    data_read: async () => ["POST", `${item}/data/read`, (await import("./artifact-data")).read] as const,
    data_runtime: async () => ["POST", `${item}/data/runtime`, (await import("./artifact-data")).runtime] as const,
    data_personal: async () => ["POST", `${item}/data/personal`, (await import("./artifact-data")).personal] as const,
    data_write: async () => ["POST", `${item}/data/write`, (await import("./artifact-data")).write] as const,
    data_snapshots: async () => ["GET", `${item}/data/snapshots`, (await import("./artifact-data")).snapshots] as const,
    data_restore: async () => ["POST", `${item}/data/restore`, (await import("./artifact-data")).restore] as const,
    workspaces: async () => ["GET", "/api/v1/workspaces", (await import("./account/organisations")).list] as const,
    workspace_create: async () => ["POST", "/api/v1/workspaces", (await import("./account/organisations")).create] as const,
    workspace_get: async () => ["GET", workspace, (await import("./account/organisations")).details] as const,
    workspace_update: async () => ["PATCH", workspace, (await import("./account/organisations")).edit] as const,
    workspace_artifacts: async () => ["GET", `${workspace}/artifacts`, (await import("./account/organisations")).artifacts] as const,
    workspace_members: async () => ["GET", `${workspace}/members`, (await import("./account/organisations")).members] as const,
    workspace_member_set: async () => ["PUT", `${workspace}/members`, (await import("./account/organisations")).changeMember] as const,
    workspace_sharing: async () => ["GET", `${workspace}/sharing-defaults`, (await import("./account/tenant-sharing-defaults")).GET] as const,
    workspace_sharing_set: async () => ["PUT", `${workspace}/sharing-defaults`, (await import("./account/tenant-sharing-defaults")).PUT] as const,
    workspace_viewers: async () => ["GET", `${workspace}/viewer-access`, (await import("./account/tenant-viewer-access")).GET] as const,
    workspace_viewers_set: async () => ["PUT", `${workspace}/viewer-access`, (await import("./account/tenant-viewer-access")).PUT] as const,
    upload_list: async () => ["GET", "/api/v1/uploads", (await import("./uploads")).GET] as const,
    upload_jobs: async () => ["GET", "/api/v1/uploads/jobs", (await import("./upload-jobs")).GET] as const,
    upload_start: async () => ["POST", "/api/v1/uploads", (await import("./uploads")).POST] as const,
    upload_commit: async () => ["POST", `/api/v1/uploads/${encodeURIComponent(versionId)}/commit`, (await import("./upload-commit")).POST] as const,
    upload_file: async () => ["PUT", `/api/v1/uploads/${encodeURIComponent(versionId)}/files/${file.split("/").map(encodeURIComponent).join("/")}`, (await import("./upload-file")).PUT] as const,
    upload_handoff: async () => ["POST", `/api/v1/uploads/${encodeURIComponent(versionId)}/handoff`, (await import("./upload-handoff")).POST] as const,
    admin_log: async () => ["GET", `${admin}/log`, (await import("./account/admin-log")).GET] as const,
    admin_overview: async () => ["GET", `${admin}/overview`, (await import("./account/admin-overview")).GET] as const,
    admin_maintenance: async () => ["POST", `${admin}/maintenance`, (await import("./account/administration")).maintenance] as const,
    admin_reconcile: async () => ["POST", `${admin}/reconcile`, (await import("./account/administration")).reconcile] as const,
    admin_preview_key: async () => ["GET", `${admin}/preview-key`, (await import("./account/administration")).previewKey] as const,
    admin_preview_key_rotate: async () => ["POST", `${admin}/preview-key`, (await import("./account/administration")).rotateKey] as const,
    admin_settings: async () => ["GET", `${admin}/settings`, (await import("./account/admin-settings")).GET] as const,
    admin_settings_set: async () => ["PUT", `${admin}/settings`, (await import("./account/admin-settings")).PUT] as const,
    admin_tag_groups: async () => ["GET", `${admin}/tag-groups`, (await import("./account/admin-tag-groups")).GET] as const,
    admin_tag_group_add: async () => ["POST", `${admin}/tag-groups`, (await import("./account/admin-tag-groups")).POST] as const,
    admin_tag_group_remove: async () => ["DELETE", `${admin}/tag-groups`, (await import("./account/admin-tag-groups")).DELETE] as const,
    admin_workspace_availability: async () => ["GET", `${admin}/workspaces/availability`, (await import("./account/organisations")).availability] as const,
    admin_users: async () => ["GET", `${admin}/users`, (await import("./account/administration")).users] as const,
    admin_user_update: async () => ["PATCH", `${admin}/users/${encodeURIComponent(key)}`, (await import("./account/administration")).updateUser] as const,
    admin_user_workspace: async () => ["PATCH", `${admin}/users/${encodeURIComponent(key)}/workspace`, (await import("./account/organisations")).assign] as const,
    admin_artifacts: async () => ["GET", `${admin}/artifacts`, (await import("./account/admin-sites")).GET] as const,
    admin_artifact_update: async () => ["PATCH", managed, (await import("./account/admin-site")).PATCH] as const,
    admin_artifact_delete: async () => ["DELETE", managed, (await import("./account/admin-site")).DELETE] as const,
    admin_artifact_owner: async () => ["POST", `${managed}/owner`, (await import("./account/admin-site-owner")).POST] as const,
    admin_artifact_files: async () => ["GET", `${managed}/download`, (await import("./account/admin-artifact")).files] as const,
    admin_artifact_versions: async () => ["GET", `${managed}/versions`, (await import("./account/admin-artifact")).versions] as const,
    admin_sharing: async () => ["GET", `${managed}/sharing`, (await import("./account/admin-artifact")).readSharing] as const,
    admin_sharing_set: async () => ["PUT", `${managed}/sharing`, (await import("./account/admin-artifact")).changeSharing] as const,
    admin_main_link: async () => ["GET", `${managed}/main-sharing`, (await import("./account/admin-artifact")).readMainLink] as const,
    admin_main_link_set: async () => ["PUT", `${managed}/main-sharing`, (await import("./account/admin-artifact")).changeMainLink] as const,
    admin_links: async () => ["GET", `${managed}/shares`, (await import("./account/admin-artifact")).listLinks] as const,
    admin_link_create: async () => ["POST", `${managed}/shares`, (await import("./account/admin-artifact")).createLink] as const,
    admin_link_update: async () => ["PATCH", managedLink, (await import("./account/admin-artifact")).changeLink] as const,
    admin_link_revoke: async () => ["DELETE", managedLink, (await import("./account/admin-artifact")).revokeLink] as const,
    admin_link_invite: async () => ["POST", `${managedLink}/grants`, (await import("./account/admin-artifact")).invite] as const,
    admin_link_uninvite: async () => ["DELETE", `${managedLink}/grants`, (await import("./account/admin-artifact")).uninvite] as const,
    admin_roles: async () => ["GET", `${managed}/bindings`, (await import("./account/admin-artifact")).listRoles] as const,
    admin_role_give: async () => ["POST", `${managed}/bindings`, (await import("./account/admin-artifact")).giveRole] as const,
    admin_role_change: async () => ["PATCH", role, (await import("./account/admin-artifact")).changeRole] as const,
    admin_role_take: async () => ["DELETE", role, (await import("./account/admin-artifact")).takeRole] as const,
  } as const;
}

export class ApplicationResponseError extends Error {
  constructor(readonly statusCode: number, readonly data: { error?: string; code?: string; effect?: string; message?: string }, readonly retryAfter?: number) {
    super(data.error ?? data.message ?? "Operation failed");
  }
}

export function copyRequestContext(from: Request, to: Request) {
  const session = backgroundSession(from), passcode = backgroundPasscode(from), share = backgroundShare(from);
  if (session) bindBackgroundSession(to, session.session);
  if (share) bindBackgroundShare(to, share);
  if (passcode) bindBackgroundPasscode(to, passcode);
  return to;
}

const common = ["authorization", ACCOUNT_HEADER, "host", "x-forwarded-proto", "x-real-ip", "x-forwarded-for", "x-artifact-share", "x-artifact-tenant", "idempotency-key", "x-artifact-operation-input"];
const browser = [...common, "origin", "cookie", "x-edit-token", "x-management-reason", "x-management-reason-encoding", "user-agent", "accept-language", ANALYTICS_CLIENT_HEADER];

/** The proof that a passcode was accepted. An agent passes it on, but never a browser's session. */
export const passcodeProof = /^(?:__Host-)?ah_(?:main|pass)_[\w-]+=[^;,\s]+$/;

export function apiRequest(source: Request, route: string, method = "GET", body?: BodyInit, { http, proof }: DispatchOptions = {}) {
  const url = new URL(requestBase(source) + route);
  const headers = new Headers();
  for (const name of http ? browser : common) if (source.headers.has(name)) headers.set(name, source.headers.get(name)!);
  if (http) {
    const query = new URL(source.url).searchParams;
    for (const name of ["t", "share"]) if (query.has(name)) url.searchParams.set(name, query.get(name)!);
  } else {
    const proofs = source.headers.get("cookie")?.split(";").map(part => part.trim()).filter(part => passcodeProof.test(part));
    if (proofs?.length) headers.set("cookie", proofs.join("; "));
    headers.set(ANALYTICS_CLIENT_HEADER, "mcp");
    headers.set("origin", url.origin);
  }
  if (proof === "instead") for (const name of ["authorization", ACCOUNT_HEADER]) headers.delete(name);
  const anonymous = proof && anonIdFromRequest(source);
  if (anonymous) headers.set("cookie", requestCookies(new Request(url, { headers })).current.anonymous + "=" + encodeURIComponent(anonymous));
  if (typeof body === "string") headers.set("content-type", "application/json");
  const init = { method, headers, body, signal: source.signal, duplex: "half" };
  return copyRequestContext(source, new Request(url, init));
}

export async function callApi(source: Request, op: Operation, args: Arguments = {}, options?: DispatchOptions) {
  const { slug = "", versionId = "", file = "", threadId = "", messageId = "", shareId = "", name = "", key = "", token = "", account = "" } = args;
  const params = { slug, versionId, threadId, messageId, shareId, key, token };
  const [method, path, handle] = await routes({ ...params, name, file, account })[op]();
  const query = new URLSearchParams();
  for (const [field, values] of Object.entries(args.query ?? {})) for (const value of [values].flat()) query.append(field, value);
  const route = query.size ? path + (path.includes("?") ? "&" : "?") + query : path;
  const payload = args.raw ?? (args.body instanceof FormData ? args.body : JSON.stringify(args.body));
  const body = payload instanceof FormData ? await new Response(payload).blob() : payload;
  const request = apiRequest(source, route, method, body, options);
  if (payload instanceof FormData && body instanceof Blob) request.headers.set("content-length", String(body.size));
  if (args.reason !== undefined) for (const [name, value] of Object.entries(managementReasonHeaders(args.reason))) request.headers.set(name, value);
  const response = await handle(request, { params: Promise.resolve({ ...params, id: key, workspaceId: key, relpath: file.split("/") }) });
  const result = response.status === 204 ? { ok: true } : await response.json();
  if (!response.ok) throw new ApplicationResponseError(response.status, result, Number(response.headers.get("retry-after")) || undefined);
  options?.observe?.(response);
  return result;
}
