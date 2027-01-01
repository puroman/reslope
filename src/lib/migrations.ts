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
    id: "0012-hosted-sites",
    sql: `CREATE TABLE hosted_sites_domains (
  id TEXT PRIMARY KEY, pattern TEXT NOT NULL UNIQUE, tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  trust TEXT NOT NULL CHECK(trust IN ('pending','verified','suspended')), challenge TEXT NOT NULL,
  include_subdomains INTEGER NOT NULL DEFAULT 0, verified_at BIGINT, checked_at BIGINT, failures INTEGER NOT NULL DEFAULT 0);
CREATE TABLE hosted_sites_bindings (
  host TEXT PRIMARY KEY, domain_id TEXT NOT NULL REFERENCES hosted_sites_domains(id) ON DELETE CASCADE,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, bound_by TEXT NOT NULL, bound_at BIGINT NOT NULL,
  state TEXT NOT NULL DEFAULT 'off' CHECK(state IN ('pending','off','on','suspended')),
  activated_by TEXT, activated_at BIGINT, approved_version TEXT, approved_revision BIGINT,
  noindex INTEGER NOT NULL DEFAULT 1, generation BIGINT NOT NULL DEFAULT 0);
CREATE INDEX hosted_sites_by_artifact ON hosted_sites_bindings(site_id);
CREATE INDEX hosted_sites_by_domain ON hosted_sites_bindings(domain_id);`,
  },
];
