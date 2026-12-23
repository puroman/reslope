import { identityRouter, withParam, withRequest } from "./identity-router";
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

export function accountRoutes() {
  return identityRouter({
    "/api/admin/log": { GET: withRequest(adminLog.GET) },
    "/api/admin/maintenance": { POST: withRequest(admin.maintenance) },
    "/api/admin/overview": { GET: withRequest(adminOverview.GET) },
    "/api/admin/preview-key": { GET: withRequest(admin.previewKey), POST: withRequest(admin.rotateKey) },
    "/api/admin/reconcile": { POST: withRequest(admin.reconcile) },
    "/api/admin/settings": { GET: withRequest(adminSettings.GET), PUT: withRequest(adminSettings.PUT) },
    "/api/admin/sites": { GET: withRequest(adminSites.GET) },
    "/api/admin/sites/:slug": { PATCH: withParam("slug", adminSite.PATCH), DELETE: withParam("slug", adminSite.DELETE) },
    "/api/admin/sites/:slug/owner": { POST: withParam("slug", adminSiteOwner.POST) },
    "/api/admin/tag-groups": { GET: withRequest(adminTagGroups.GET), POST: withRequest(adminTagGroups.POST), DELETE: withRequest(adminTagGroups.DELETE) },
    "/api/admin/tenants/availability": { GET: withRequest(organisations.availability) },
    "/api/admin/users": { GET: withRequest(admin.users) },
    "/api/admin/users/:id": { PATCH: withParam("id", admin.updateUser) },
    "/api/admin/users/:id/tenant": { PATCH: withParam("id", organisations.assign) },
    "/api/authorization/bindings": { GET: withRequest(bindings.GET), POST: withRequest(bindings.POST) },
    "/api/authorization/bindings/:id": { PATCH: withParam("id", bindings.PATCH), DELETE: withParam("id", bindings.DELETE) },
    "/api/authorization/effective": { GET: withRequest(effective.GET) },
    "/api/authorization/resources": { GET: withRequest(resources.GET) },
    "/api/authorization/roles": { GET: withRequest(roles.GET) },
    "/api/authorization/subjects": { GET: withRequest(subjects.GET) },
    "/api/me/folders/assignments": { PUT: withRequest(folders.PUT) },
    "/api/me/folders/import": { POST: withRequest(folderImport.POST) },
    "/api/me/folders/:id": { PATCH: withParam("id", folders.PATCH), DELETE: withParam("id", folders.DELETE) },
    "/api/me/pins": { GET: withRequest(pins.GET), POST: withRequest(pins.POST) },
    "/api/me/pins/:slug": { PUT: withParam("slug", pins.PUT), DELETE: withParam("slug", pins.DELETE) },
    "/api/me/sharing/batch": { POST: withRequest(sharingBatch.POST) },
    "/api/me/sharing/move": { POST: withRequest(sharingMove.POST) },
    "/api/me/sharing/preferences": { GET: withRequest(sharingPreferences.GET), PUT: withRequest(sharingPreferences.PUT) },
    "/api/me/sharing/scopes": { GET: withRequest(sharingScopes.GET), POST: withRequest(sharingScopes.POST) },
    "/api/me/sharing/summary": { GET: withRequest(sharingSummary.GET) },
    "/api/notifications": { GET: withRequest(notifications.GET), POST: withRequest(notifications.POST) },
    "/api/notifications/:id": { GET: withParam("id", notifications.readTarget) },
    "/api/tenants": { GET: withRequest(organisations.list), POST: withRequest(organisations.create) },
    "/api/tenants/:tenantId": { PATCH: withParam("tenantId", organisations.edit), GET: withParam("tenantId", organisations.details) },
    "/api/tenants/:tenantId/members": { GET: withParam("tenantId", organisations.members), PUT: withParam("tenantId", organisations.changeMember) },
    "/api/tenants/:tenantId/sharing-defaults": { GET: withParam("tenantId", tenantSharingDefaults.GET), PUT: withParam("tenantId", tenantSharingDefaults.PUT) },
    "/api/tenants/:tenantId/viewer-access": { GET: withParam("tenantId", tenantViewerAccess.GET), PUT: withParam("tenantId", tenantViewerAccess.PUT) },
    "/api/me/folders": { GET: withRequest(folders.GET), POST: withRequest(folders.POST) },
    "/api/me/sites": { GET: withRequest(sites.GET) },
  });
}
