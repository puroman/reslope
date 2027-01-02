/** A follower that missed a change to its folder is closed until it catches up, so it never keeps an older, wider policy. */
const sameTerms = (state: string, scope: string) => `${scope}.audience=${state}.audience AND ${scope}.comments=${state}.comments`;

export const mainSharingActiveSql = `NOT EXISTS (
  SELECT 1 FROM site_sharing_state scoped
  WHERE scoped.site_id=s.id AND scoped.source IN ('folder','all') AND (
    scoped.owner_id IS NULL OR scoped.owner_id<>s.owner_id OR s.owner_id IS NULL OR
    NOT EXISTS (SELECT 1 FROM sharing_scopes scope WHERE scope.id=scoped.source_id AND scope.enabled=1 AND scope.owner_id=scoped.owner_id AND ${sameTerms("scoped", "scope")})
  )
)`;

export const sharingJoin = `LEFT JOIN site_sharing_state state ON state.site_id=s.id LEFT JOIN sharing_scopes active_scope ON active_scope.id=state.source_id AND active_scope.enabled=1 AND active_scope.owner_id=state.owner_id AND ${sameTerms("state", "active_scope")}`;
export const joinedSharingActive = "(state.source IS NULL OR state.source NOT IN ('folder','all') OR (state.owner_id=s.owner_id AND active_scope.id IS NOT NULL))";

/** Whether `s` is served without a sandbox somewhere: on a host name that its owner switched on, or as a share on the share domain. */
export const activatedSql = `(EXISTS (SELECT 1 FROM hosted_sites_bindings hb WHERE hb.site_id=s.id AND hb.state='on')
  OR EXISTS (SELECT 1 FROM hosted_sites_shares hs WHERE hs.site_id=s.id AND hs.revoked_at IS NULL))`;

export function teamReadableSql(user: string, joined = false) {
  const alias = joined ? "state" : "tst";
  const audience = `(${alias}.audience='login' OR (${alias}.audience='tenant'
    AND EXISTS (SELECT 1 FROM tenant_members ttm WHERE ttm.tenant_id=s.tenant_id AND ttm.user_id=${user})))`;
  return `(s.taken_down_at IS NULL AND ${joined ? joinedSharingActive : mainSharingActiveSql}
    AND EXISTS (SELECT 1 FROM users tu WHERE tu.id=${user} AND tu.disabled_at IS NULL AND tu.guest_since IS NULL)
    AND ${joined ? audience : `EXISTS (SELECT 1 FROM site_sharing_state tst WHERE tst.site_id=s.id AND ${audience})`})`;
}

/**
 * Whether `user` may edit `s` because its main link admits their account. Requests, lists and search all use this rule.
 * It reads the saved installation setting itself, since other servers cache settings for a while. `environment` is what counts without one.
 */
export function viewerEditSql(user: string, environment: "edit" | "view") {
  return `(s.owner_id IS NOT NULL AND s.tenant_id<>'anonymous' AND s.deleted_at IS NULL AND s.taken_down_at IS NULL AND NOT ${activatedSql}
    AND COALESCE((SELECT a.access FROM site_viewer_access a WHERE a.site_id=s.id),
      (SELECT a.access FROM tenant_viewer_access a WHERE a.tenant_id=s.tenant_id),
      (SELECT CASE g.value WHEN '"edit"' THEN 'edit' WHEN '"view"' THEN 'view' END FROM settings g WHERE g.scope='global' AND g.key='defaultViewerAccess'),
      '${environment === "edit" ? "edit" : "view"}')='edit'
    AND (${teamReadableSql(user)} OR (COALESCE(s.visibility,'public')<>'private' AND ${mainSharingActiveSql}
      AND EXISTS (SELECT 1 FROM users vu WHERE vu.id=${user} AND vu.disabled_at IS NULL AND vu.guest_since IS NULL))))`;
}

export const publicDiscoverySql = `COALESCE(s.visibility, 'public') = 'public' AND s.taken_down_at IS NULL AND ${mainSharingActiveSql}`;

/** A named role or accepted invitation, never just a visit through an independent link. */
export const collaboratorSql = (user: string) => `(EXISTS (SELECT 1 FROM authorization_site_members c
  WHERE c.site_id=s.id AND c.subject_type<>'everyone' AND c.user_id=${user})
  OR EXISTS (SELECT 1 FROM app_members am WHERE am.site_id=s.id AND am.user_id=${user}))`;
