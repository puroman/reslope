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
    // No path, file read or guess for old documents. A cover belongs to the version its author saw.
    id: "0008-artifact-covers",
    sql: `ALTER TABLE versions ADD COLUMN document_format TEXT CHECK(document_format IN ('pdf','ppt','pptx','doc','docx'));
ALTER TABLE site_previews ADD COLUMN cover_version_id TEXT;`,
  },
];
