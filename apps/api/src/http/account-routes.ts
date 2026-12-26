import { identityRouter, withParam, withParams, withRequest } from "./identity-router";
import * as adminArtifact from "@/lib/application/account/admin-artifact";
import * as adminLog from "@/lib/application/account/admin-log";
import * as admin from "@/lib/application/account/administration";
import * as adminOverview from "@/lib/application/account/admin-overview";
import * as adminSettings from "@/lib/application/account/admin-settings";
import * as adminSites from "@/lib/application/account/admin-sites";
import * as adminSite from "@/lib/application/account/admin-site";
import * as adminSiteOwner from "@/lib/application/account/admin-site-owner";
import * as adminTagGroups from "@/lib/application/account/admin-tag-groups";
import * as bindings from "@/lib/application/account/bindings";
import * as effective from "@/lib/application/account/authorization-effective";
import * as resources from "@/lib/application/account/authorization-resources";
import * as roles from "@/lib/application/account/authorization-roles";
import * as subjects from "@/lib/application/account/authorization-subjects";
import * as folderImport from "@/lib/application/account/folder-import";
import * as pins from "@/lib/application/account/pins";
import * as sharingBatch from "@/lib/application/account/sharing-batch";
import * as sharingMove from "@/lib/application/account/sharing-move";
import * as sharingPreferences from "@/lib/application/account/sharing-preferences";
import * as sharingScopes from "@/lib/application/account/sharing-scopes";
import * as sharingSummary from "@/lib/application/account/sharing-summary";
import * as notifications from "@/lib/application/account/notifications";
import * as organisations from "@/lib/application/account/organisations";
import * as tenantSharingDefaults from "@/lib/application/account/tenant-sharing-defaults";
import * as tenantViewerAccess from "@/lib/application/account/tenant-viewer-access";
import * as folders from "@/lib/application/account/filing";
import * as sites from "@/lib/application/account/inventory";

/** Somebody else's artifact, for an administrator with a reason. */
function administeredArtifact() {
  const item = "/api/v1/admin/artifacts/:slug", link = item + "/shares/:shareId";
  return {
    [item + "/download"]: { GET: withParams(adminArtifact.download) },
    [item + "/versions"]: { GET: withParams(adminArtifact.versions) },
    [item + "/sharing"]: { GET: withParams(adminArtifact.readSharing), PUT: withParams(adminArtifact.changeSharing) },
    [item + "/main-sharing"]: { GET: withParams(adminArtifact.readMainLink), PUT: withParams(adminArtifact.changeMainLink) },
    [item + "/shares"]: { GET: withParams(adminArtifact.listLinks), POST: withParams(adminArtifact.createLink) },
    [link]: { PATCH: withParams(adminArtifact.changeLink), DELETE: withParams(adminArtifact.revokeLink) },
    [link + "/grants"]: { POST: withParams(adminArtifact.invite), DELETE: withParams(adminArtifact.uninvite) },
    [item + "/bindings"]: { GET: withParams(adminArtifact.listRoles), POST: withParams(adminArtifact.giveRole) },
    [item + "/bindings/:id"]: { PATCH: withParams(adminArtifact.changeRole), DELETE: withParams(adminArtifact.takeRole) },
  };
}

export function accountRoutes() {
  return identityRouter({
    "/api/v1/admin/log": { GET: withRequest(adminLog.GET) },
    "/api/v1/admin/maintenance": { POST: withRequest(admin.maintenance) },
    "/api/v1/admin/overview": { GET: withRequest(adminOverview.GET) },
    "/api/v1/admin/preview-key": { GET: withRequest(admin.previewKey), POST: withRequest(admin.rotateKey) },
    "/api/v1/admin/reconcile": { POST: withRequest(admin.reconcile) },
    "/api/v1/admin/settings": { GET: withRequest(adminSettings.GET), PUT: withRequest(adminSettings.PUT) },
    "/api/v1/admin/artifacts": { GET: withRequest(adminSites.GET) },
    "/api/v1/admin/artifacts/:slug": { PATCH: withParam("slug", adminSite.PATCH), DELETE: withParam("slug", adminSite.DELETE) },
    ...administeredArtifact(),
    "/api/v1/admin/artifacts/:slug/owner": { POST: withParam("slug", adminSiteOwner.POST) },
    "/api/v1/admin/tag-groups": { GET: withRequest(adminTagGroups.GET), POST: withRequest(adminTagGroups.POST), DELETE: withRequest(adminTagGroups.DELETE) },
    "/api/v1/admin/workspaces/availability": { GET: withRequest(organisations.availability) },
    "/api/v1/admin/users": { GET: withRequest(admin.users) },
    "/api/v1/admin/users/:id": { PATCH: withParam("id", admin.updateUser) },
    "/api/v1/admin/users/:id/workspace": { PATCH: withParam("id", organisations.assign) },
    "/api/v1/authorization/bindings": { GET: withRequest(bindings.GET), POST: withRequest(bindings.POST) },
    "/api/v1/authorization/bindings/:id": { PATCH: withParam("id", bindings.PATCH), DELETE: withParam("id", bindings.DELETE) },
    "/api/v1/authorization/effective": { GET: withRequest(effective.GET) },
    "/api/v1/authorization/resources": { GET: withRequest(resources.GET) },
    "/api/v1/authorization/roles": { GET: withRequest(roles.GET) },
    "/api/v1/authorization/subjects": { GET: withRequest(subjects.GET) },
    "/api/v1/me/folders/assignments": { PUT: withRequest(folders.PUT) },
    "/api/v1/me/folders/import": { POST: withRequest(folderImport.POST) },
    "/api/v1/me/folders/:id": { PATCH: withParam("id", folders.PATCH), DELETE: withParam("id", folders.DELETE) },
    "/api/v1/me/pins": { GET: withRequest(pins.GET), POST: withRequest(pins.POST) },
    "/api/v1/me/pins/:slug": { PUT: withParam("slug", pins.PUT), DELETE: withParam("slug", pins.DELETE) },
    "/api/v1/me/sharing/batch": { POST: withRequest(sharingBatch.POST) },
    "/api/v1/me/sharing/move": { POST: withRequest(sharingMove.POST) },
    "/api/v1/me/sharing/preferences": { GET: withRequest(sharingPreferences.GET), PUT: withRequest(sharingPreferences.PUT) },
    "/api/v1/me/sharing/scopes": { GET: withRequest(sharingScopes.GET), POST: withRequest(sharingScopes.POST) },
    "/api/v1/me/sharing/summary": { GET: withRequest(sharingSummary.GET) },
    "/api/v1/notifications": { GET: withRequest(notifications.GET), POST: withRequest(notifications.POST) },
    "/api/v1/notifications/:id": { GET: withParam("id", notifications.readTarget) },
    "/api/v1/workspaces": { GET: withRequest(organisations.list), POST: withRequest(organisations.create) },
    "/api/v1/workspaces/:workspaceId": { PATCH: withParam("workspaceId", organisations.edit), GET: withParam("workspaceId", organisations.details) },
    "/api/v1/workspaces/:workspaceId/artifacts": { GET: withParam("workspaceId", organisations.artifacts) },
    "/api/v1/workspaces/:workspaceId/members": { GET: withParam("workspaceId", organisations.members), PUT: withParam("workspaceId", organisations.changeMember) },
    "/api/v1/workspaces/:workspaceId/sharing-defaults": { GET: withParam("workspaceId", tenantSharingDefaults.GET), PUT: withParam("workspaceId", tenantSharingDefaults.PUT) },
    "/api/v1/workspaces/:workspaceId/viewer-access": { GET: withParam("workspaceId", tenantViewerAccess.GET), PUT: withParam("workspaceId", tenantViewerAccess.PUT) },
    "/api/v1/me/folders": { GET: withRequest(folders.GET), POST: withRequest(folders.POST) },
    "/api/v1/me/artifacts": { GET: withRequest(sites.GET) },
  });
}
