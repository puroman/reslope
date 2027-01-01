import { joinedSharingActive, mainSharingActiveSql } from "@/lib/sharing-sql";

/** SQL on `sites s` that says how a listed artifact is shared. `now` is SQL too, see `clockSql`. `joined` reads the state from `sharingJoin` instead of subqueries. */
export function listedSharingSql(now: string, joined = false) {
  const hasVersion = (id: string) => `EXISTS (SELECT 1 FROM versions v WHERE v.site_id=s.id AND v.id=${id})`;
  const audience = `CASE WHEN s.taken_down_at IS NULL AND ${joined ? joinedSharingActive : mainSharingActiveSql} AND ${hasVersion("s.current_version_id")}
    THEN COALESCE(${joined ? "state.audience" : "(SELECT st.audience FROM site_sharing_state st WHERE st.site_id=s.id)"},
      CASE s.visibility WHEN 'unlisted' THEN 'anyone' ELSE s.visibility END) ELSE 'private' END`;
  const members = `((s.taken_down_at IS NULL AND EXISTS (SELECT 1 FROM app_invitations i
    WHERE i.site_id=s.id AND (i.joined_at IS NOT NULL OR i.expires_at>${now}))) OR EXISTS (SELECT 1 FROM role_bindings b
    JOIN role_permissions rp ON rp.role_id=b.role_id AND rp.permission_code='site.read'
    WHERE b.resource_site_id=s.id AND (b.subject_type='everyone' AND s.taken_down_at IS NULL
      OR b.subject_type='tenant' AND b.subject_tenant_id=s.tenant_id
      OR b.subject_type='user' AND b.subject_user_id<>s.owner_id AND EXISTS (SELECT 1 FROM users u
        JOIN tenant_members m ON m.user_id=u.id AND m.tenant_id=s.tenant_id WHERE u.id=b.subject_user_id AND u.disabled_at IS NULL))))`;
  // An invitation to the owner's own account or address shares nothing.
  const invitesOthers = `EXISTS (SELECT 1 FROM share_grants g LEFT JOIN users owner ON owner.id=s.owner_id WHERE g.share_id=sh.id AND (
    g.email<>'' AND NOT COALESCE(owner.email_verified AND LOWER(owner.email)=LOWER(g.email),FALSE)
    OR g.user_id<>s.owner_id AND EXISTS (SELECT 1 FROM users u WHERE u.id=g.user_id AND u.disabled_at IS NULL)))`;
  const links = `(s.taken_down_at IS NULL AND EXISTS (SELECT 1 FROM site_shares sh WHERE sh.site_id=s.id AND sh.revoked_at IS NULL
    AND (sh.expires_at IS NULL OR sh.expires_at>${now}) AND ${hasVersion("COALESCE(sh.version_id,s.current_version_id)")}
    AND (sh.policy IN ('public','login') OR sh.policy='passcode' AND sh.passcode_hash IS NOT NULL OR sh.policy='people' AND ${invitesOthers})))`;
  return { audience, members, links, shared: `((${audience})<>'private' OR ${members} OR ${links})` };
}
