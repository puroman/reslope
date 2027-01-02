import type { Dialect } from "./schema";

/** One change to the database after the 0001 baseline. Once released it is never edited, renumbered or removed. */
export interface Migration {
  /** Four digits and a name. Migrations run in this order. */
  id: string;
  /** Runs in one transaction with the others, so it cannot contain COMMIT or CREATE INDEX CONCURRENTLY. */
  sql: string | Record<Dialect, string>;
  /** The previous release cannot work with the result. It then refuses to start instead of damaging data. */
  breaking?: true;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    // 0.2.2 created these tables on every start, so they can exist already.
    id: "0002-viewer-access",
    sql: `CREATE TABLE IF NOT EXISTS site_viewer_access (site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  access TEXT NOT NULL CHECK (access IN ('edit','view')), updated_by TEXT, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS tenant_viewer_access (tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  access TEXT NOT NULL CHECK (access IN ('edit','view')), updated_by TEXT, updated_at BIGINT NOT NULL);`,
  },
  {
    // 0.2.2 added these grants on every start too.
    id: "0003-editor-management",
    sql: `INSERT INTO role_permissions(role_id,permission_code) VALUES
  ('editor','site.rename'),('editor','site.version.rollback'),('editor','site.version.official.manage'),
  ('editor','site.lifecycle.manage'),('editor','site.sharing.manage'),('editor','site.members.manage'),
  ('editor','site.audit.read'),('editor','comment.moderate'),('editor','comment.aggregate')
  ON CONFLICT DO NOTHING;`,
  },
  {
    // A session opened by an app ends with the connection that opened it.
    id: "0004-app-sessions",
    sql: `ALTER TABLE sessions ADD COLUMN grant_id TEXT;
CREATE INDEX idx_sessions_grant ON sessions(grant_id) WHERE grant_id IS NOT NULL;`,
  },
  {
    // A token may carry extra powers that a person approved, and then it ends. Existing tokens have neither.
    id: "0005-token-scopes",
    sql: `ALTER TABLE publish_tokens ADD COLUMN scopes TEXT;
ALTER TABLE publish_tokens ADD COLUMN expires_at BIGINT;
ALTER TABLE device_grants ADD COLUMN name TEXT;
ALTER TABLE device_grants ADD COLUMN scopes TEXT;
ALTER TABLE device_grants ADD COLUMN token_expires_at BIGINT;`,
  },
  {
    // The personal token that made a change. Older entries do not name one.
    id: "0006-token-log",
    sql: `ALTER TABLE admin_log ADD COLUMN token_id TEXT;
ALTER TABLE rbac_audit ADD COLUMN token_id TEXT;`,
  },
  {
    id: "0007-template-library",
    sql: `CREATE TABLE artifact_templates (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id TEXT NOT NULL, version_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('personal','workspace')), binding_id TEXT,
  title TEXT NOT NULL, description TEXT NOT NULL, aliases TEXT NOT NULL, instructions TEXT NOT NULL,
  created_at BIGINT NOT NULL, FOREIGN KEY(site_id,version_id) REFERENCES versions(site_id,id) ON DELETE CASCADE);
CREATE INDEX templates_workspace ON artifact_templates(tenant_id,scope,creator_id);
CREATE INDEX templates_version ON artifact_templates(site_id,version_id);
CREATE TABLE template_requests (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, template_id TEXT NOT NULL, site_id TEXT,
  version_id TEXT NOT NULL, PRIMARY KEY(tenant_id,user_id,request_id));`,
  },
  {
    // The path of the picture that `reslope.json` names. Versions from before do not name one.
    id: "0008-version-icon",
    sql: "ALTER TABLE versions ADD COLUMN icon TEXT;",
  },
  {
    // Tags of a person's own folders, which the pages call collections. Nobody else sees them.
    id: "0009-folder-tags",
    sql: `CREATE TABLE IF NOT EXISTS folder_tags (folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  tag TEXT NOT NULL, added_at BIGINT NOT NULL, PRIMARY KEY (folder_id, tag));`,
  },
  {
    id: "0010-app-invitations",
    sql: `CREATE TABLE app_invitations (
  id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL, joined_at BIGINT,
  UNIQUE(site_id,email), CHECK (joined_at IS NULL OR user_id IS NOT NULL));
CREATE UNIQUE INDEX app_invitations_user ON app_invitations(user_id,site_id) WHERE joined_at IS NOT NULL;
CREATE VIEW app_members AS SELECT i.site_id,i.user_id FROM app_invitations i
  JOIN sites s ON s.id=i.site_id AND s.deleted_at IS NULL AND s.taken_down_at IS NULL
  JOIN tenants t ON t.id=s.tenant_id AND t.disabled_at IS NULL
  JOIN users u ON u.id=i.user_id AND u.disabled_at IS NULL
  WHERE i.joined_at IS NOT NULL;`,
  },
  {
    id: "0011-upload-receipts",
    sql: {
      sqlite: "SELECT 1;",
      postgres: `ALTER TABLE upload_sessions ADD COLUMN receipt_revision TEXT;
CREATE TABLE upload_receipts (
  version_id TEXT NOT NULL REFERENCES upload_sessions(version_id) ON DELETE CASCADE,
  position INTEGER NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(version_id,position));`,
    },
  },
  {
    // A personal token can approve an app, for no longer than it lives itself. Null for a person at a browser.
    id: "0012-app-approval-end",
    sql: "ALTER TABLE oauth_authorizations ADD COLUMN grant_expires_at BIGINT;",
  },
  {
    id: "0013-hosted-sites",
    sql: `INSERT INTO permissions VALUES ('site.publish','site','Publish content that is served without a sandbox');
INSERT INTO role_permissions SELECT role_id,'site.publish' FROM role_permissions WHERE permission_code='site.admins.manage';
INSERT INTO role_permissions VALUES ('site-admin','site.publish');
CREATE TABLE hosted_sites_state (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE, generation BIGINT NOT NULL DEFAULT 0,
  require_review INTEGER, held INTEGER NOT NULL DEFAULT 0, cleared_version TEXT, cleared_at BIGINT);
CREATE TABLE hosted_sites_domains (
  id TEXT PRIMARY KEY, pattern TEXT NOT NULL UNIQUE, tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  trust TEXT NOT NULL CHECK(trust IN ('pending','verified','suspended')), source TEXT NOT NULL DEFAULT 'dns' CHECK(source IN ('dns','local')),
  challenge TEXT NOT NULL, include_subdomains INTEGER NOT NULL DEFAULT 0, auto_restore INTEGER NOT NULL DEFAULT 0, added_by TEXT, added_at BIGINT NOT NULL,
  verified_at BIGINT, checked_at BIGINT, failures INTEGER NOT NULL DEFAULT 0);
CREATE TABLE hosted_sites_bindings (
  host TEXT PRIMARY KEY, domain_id TEXT NOT NULL REFERENCES hosted_sites_domains(id) ON DELETE CASCADE,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, bound_by TEXT NOT NULL, bound_at BIGINT NOT NULL,
  state TEXT NOT NULL DEFAULT 'off' CHECK(state IN ('pending','off','on','suspended','redirect')),
  activated_by TEXT, activated_at BIGINT, activated_with TEXT, approved_version TEXT, approved_revision BIGINT,
  canonical INTEGER NOT NULL DEFAULT 0, staging INTEGER NOT NULL DEFAULT 0, redirect_until BIGINT, ready_at BIGINT, clear_until BIGINT);
CREATE INDEX hosted_sites_by_artifact ON hosted_sites_bindings(site_id);
CREATE INDEX hosted_sites_by_domain ON hosted_sites_bindings(domain_id);
CREATE TABLE hosted_sites_host_history (
  host TEXT NOT NULL, site_id TEXT NOT NULL, first_at BIGINT NOT NULL, last_at BIGINT NOT NULL, PRIMARY KEY(host,site_id));
CREATE TABLE hosted_sites_host_unlocks (
  id TEXT PRIMARY KEY, host TEXT NOT NULL, site_id TEXT NOT NULL, unlocked_by TEXT NOT NULL, reason TEXT NOT NULL,
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, used_at BIGINT);
CREATE TABLE hosted_sites_managers (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, origin TEXT NOT NULL,
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, last_used_at BIGINT, revoked_at BIGINT);
CREATE TABLE hosted_sites_grants (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  secret_hash TEXT UNIQUE, connection_id TEXT, scopes TEXT NOT NULL, artifacts TEXT NOT NULL, allow_create INTEGER NOT NULL,
  hostnames TEXT NOT NULL, admin_options TEXT NOT NULL, limits TEXT NOT NULL, created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
  last_used_at BIGINT, revoked_at BIGINT, revoked_by TEXT);
CREATE INDEX hosted_sites_grants_by_user ON hosted_sites_grants(user_id);
CREATE INDEX hosted_sites_grants_by_connection ON hosted_sites_grants(connection_id);
CREATE TABLE hosted_sites_audit (
  id TEXT PRIMARY KEY, at BIGINT NOT NULL, user_id TEXT, owner_id TEXT, credential_id TEXT, credential_name TEXT, via TEXT NOT NULL,
  action TEXT NOT NULL, site_id TEXT, target TEXT, before_state TEXT, after_state TEXT, result TEXT NOT NULL, counted TEXT, request_id TEXT NOT NULL);
CREATE INDEX hosted_sites_audit_by_owner ON hosted_sites_audit(owner_id,at);
CREATE INDEX hosted_sites_audit_by_credential ON hosted_sites_audit(credential_id,at);
CREATE INDEX hosted_sites_audit_by_site ON hosted_sites_audit(site_id,at);
CREATE TABLE hosted_sites_notices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, site_id TEXT, message TEXT NOT NULL,
  created_at BIGINT NOT NULL, read_at BIGINT);
CREATE INDEX hosted_sites_notices_by_user ON hosted_sites_notices(user_id,created_at);
CREATE TABLE hosted_sites_reviews (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, subject TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('waiting','approved','rejected','cancelled')),
  asked_by TEXT, asked_with TEXT, asked_at BIGINT NOT NULL, decided_by TEXT, decided_with TEXT, decided_at BIGINT, note TEXT, answer TEXT, UNIQUE(site_id,subject));
CREATE TABLE hosted_sites_authors (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, subject TEXT NOT NULL, credential_id TEXT NOT NULL, PRIMARY KEY(site_id,subject));
CREATE TABLE hosted_sites_publications (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, at BIGINT NOT NULL, kind TEXT NOT NULL,
  record_id TEXT, before_id TEXT, after_id TEXT, user_id TEXT, credential_id TEXT, generation BIGINT NOT NULL);
CREATE INDEX hosted_sites_publications_by_site ON hosted_sites_publications(site_id,generation);
CREATE INDEX hosted_sites_publications_by_credential ON hosted_sites_publications(credential_id);
CREATE TABLE hosted_sites_shares (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL, share_id TEXT, version_id TEXT, opted_by TEXT NOT NULL, opted_with TEXT, opted_at BIGINT NOT NULL,
  generation BIGINT NOT NULL DEFAULT 0, revoked_at BIGINT, revoked_reason TEXT);
CREATE INDEX hosted_sites_shares_by_site ON hosted_sites_shares(site_id);
CREATE TABLE hosted_sites_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT, updated_at BIGINT NOT NULL);
CREATE TABLE hosted_sites_records (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, collection TEXT NOT NULL, id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('draft','review','archived')), working_id TEXT NOT NULL, published_id TEXT, locale TEXT NOT NULL DEFAULT '', translation_of TEXT,
  published_at BIGINT, first_published_at BIGINT, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY(site_id,collection,id));
CREATE INDEX hosted_sites_records_published ON hosted_sites_records(site_id,collection,first_published_at) WHERE published_id IS NOT NULL;
CREATE TABLE hosted_sites_revisions (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, collection TEXT NOT NULL, record_id TEXT NOT NULL, number INTEGER NOT NULL,
  data TEXT NOT NULL, slug TEXT, schema_version TEXT NOT NULL, translation_of TEXT, user_id TEXT, credential_id TEXT, created_at BIGINT NOT NULL, published_at BIGINT, note TEXT,
  UNIQUE(site_id,collection,record_id,number));
CREATE TABLE hosted_sites_slugs (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, collection TEXT NOT NULL, locale TEXT NOT NULL DEFAULT '', slug TEXT NOT NULL,
  record_id TEXT NOT NULL, redirect INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(site_id,collection,locale,slug));
CREATE INDEX hosted_sites_slugs_by_record ON hosted_sites_slugs(site_id,collection,record_id);
CREATE TABLE hosted_sites_schedules (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, collection TEXT NOT NULL, record_id TEXT NOT NULL, revision_id TEXT NOT NULL,
  publish_at BIGINT NOT NULL, user_id TEXT NOT NULL, credential_id TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('waiting','done','cancelled','failed')), reason TEXT, decided_at BIGINT);
CREATE INDEX hosted_sites_schedules_due ON hosted_sites_schedules(publish_at) WHERE state='waiting';
CREATE INDEX hosted_sites_schedules_by_site ON hosted_sites_schedules(site_id);
CREATE TABLE hosted_sites_media (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, hash TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, bytes BIGINT NOT NULL,
  width INTEGER, height INTEGER, alt TEXT NOT NULL DEFAULT '', variants TEXT NOT NULL DEFAULT '[]', replaced_by TEXT, user_id TEXT, credential_id TEXT,
  created_at BIGINT NOT NULL, unused_since BIGINT, deleted_at BIGINT);
CREATE INDEX hosted_sites_media_by_site ON hosted_sites_media(site_id,created_at);
CREATE INDEX hosted_sites_media_by_hash ON hosted_sites_media(site_id,hash);
CREATE TABLE hosted_sites_media_uses (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, media_id TEXT NOT NULL, source TEXT NOT NULL, live INTEGER NOT NULL, PRIMARY KEY(site_id,media_id,source));
CREATE TABLE hosted_sites_previews (
  id TEXT PRIMARY KEY, host TEXT UNIQUE, link_hash TEXT NOT NULL UNIQUE, session_hash TEXT UNIQUE, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, version_id TEXT NOT NULL,
  revisions TEXT NOT NULL, user_id TEXT NOT NULL, credential_id TEXT NOT NULL, created_at BIGINT NOT NULL, link_until BIGINT NOT NULL, expires_at BIGINT NOT NULL, revoked_at BIGINT);
CREATE INDEX hosted_sites_previews_by_site ON hosted_sites_previews(site_id);
CREATE TABLE hosted_sites_webhooks (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, url TEXT NOT NULL, events TEXT NOT NULL, secret TEXT NOT NULL, user_id TEXT NOT NULL,
  credential_id TEXT NOT NULL, created_at BIGINT NOT NULL, disabled_at BIGINT, disabled_reason TEXT);
CREATE INDEX hosted_sites_webhooks_by_site ON hosted_sites_webhooks(site_id);
CREATE TABLE hosted_sites_plugins (
  name TEXT PRIMARY KEY, manifest TEXT NOT NULL, code TEXT NOT NULL, hash TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', granted TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 0,
  installed_by TEXT, credential_id TEXT, installed_at BIGINT NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE hosted_sites_plugin_uses (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, plugin TEXT NOT NULL, PRIMARY KEY(site_id,plugin));
CREATE TABLE hosted_sites_imports (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, name TEXT NOT NULL, collection TEXT NOT NULL, source TEXT NOT NULL, secret TEXT, every BIGINT, next_at BIGINT,
  user_id TEXT NOT NULL, credential_id TEXT NOT NULL, created_at BIGINT NOT NULL, stopped_reason TEXT, failures INTEGER NOT NULL DEFAULT 0, last_at BIGINT, last_result TEXT, UNIQUE(site_id,name));
CREATE INDEX hosted_sites_imports_due ON hosted_sites_imports(next_at) WHERE next_at IS NOT NULL;
CREATE TABLE hosted_sites_deliveries (
  id TEXT PRIMARY KEY, webhook_id TEXT REFERENCES hosted_sites_webhooks(id) ON DELETE CASCADE, plugin TEXT REFERENCES hosted_sites_plugins(name) ON DELETE CASCADE, event TEXT NOT NULL, payload TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('waiting','sent','failed')), attempts INTEGER NOT NULL DEFAULT 0, next_at BIGINT NOT NULL, status INTEGER, error TEXT, created_at BIGINT NOT NULL, finished_at BIGINT);
CREATE INDEX hosted_sites_deliveries_due ON hosted_sites_deliveries(next_at) WHERE state='waiting';
CREATE INDEX hosted_sites_deliveries_by_webhook ON hosted_sites_deliveries(webhook_id,created_at);
CREATE TABLE hosted_sites_data_moves (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, collection TEXT NOT NULL, documents INTEGER NOT NULL, moved_at BIGINT NOT NULL, removed_at BIGINT, PRIMARY KEY(site_id,collection));
CREATE TABLE hosted_sites_notes (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, collection TEXT NOT NULL, record_id TEXT NOT NULL, field TEXT, quote TEXT, parent_id TEXT,
  revision_id TEXT NOT NULL, body TEXT NOT NULL, user_id TEXT NOT NULL, credential_id TEXT NOT NULL, created_at BIGINT NOT NULL, resolved_at BIGINT, resolved_by TEXT, addressed_by TEXT);
CREATE INDEX hosted_sites_notes_by_record ON hosted_sites_notes(site_id,collection,record_id,created_at);
CREATE TABLE hosted_sites_tenants (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE, quotas TEXT NOT NULL DEFAULT '{}', suspended_reason TEXT, updated_at BIGINT NOT NULL);
CREATE TABLE hosted_sites_traffic (tenant_id TEXT NOT NULL, month TEXT NOT NULL, requests BIGINT NOT NULL, bytes BIGINT NOT NULL, PRIMARY KEY(tenant_id,month));
CREATE TABLE hosted_sites_reports (
  id TEXT PRIMARY KEY, host TEXT NOT NULL, site_id TEXT, address TEXT NOT NULL, reason TEXT NOT NULL, contact TEXT, created_at BIGINT NOT NULL, closed_at BIGINT, closed_by TEXT, decision TEXT);`,
  },
  {
    // The icon that somebody set for a site, drawn as a small PNG. It wins over the one in the version.
    id: "0014-site-icons",
    sql: `CREATE TABLE hosted_sites_icons (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE, picture TEXT NOT NULL, hash TEXT NOT NULL, user_id TEXT, credential_id TEXT, updated_at BIGINT NOT NULL);`,
  },
];
