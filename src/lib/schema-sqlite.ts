import { permissions, tenants, rolePermissions } from "./schema-seed";

export const schema = String.raw`
CREATE TABLE sites (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        current_version_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        edit_token TEXT
      , owner_id TEXT REFERENCES users(id), visibility TEXT NOT NULL DEFAULT 'public', anon_owner_id TEXT, taken_down_at INTEGER, taken_down_reason TEXT, purged_at INTEGER, tenant_id TEXT NOT NULL DEFAULT 'anonymous', official_version_id TEXT REFERENCES versions(id) ON DELETE SET NULL, official_set_at BIGINT, official_set_by TEXT, official_revision BIGINT NOT NULL DEFAULT 0, has_data_upload BOOLEAN NOT NULL DEFAULT FALSE, purge_started_at BIGINT, thumbnail_data_epoch BIGINT NOT NULL DEFAULT 0, data_copy_allowed BOOLEAN NOT NULL DEFAULT TRUE, connector_manual_run_at BIGINT, lifecycle_state TEXT NOT NULL DEFAULT 'active' CHECK(lifecycle_state IN ('active','retired','superseded')), lifecycle_reason TEXT, lifecycle_replacement_id TEXT, lifecycle_revision BIGINT NOT NULL DEFAULT 0, draft BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE versions (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        entry TEXT NOT NULL,
        file_count INTEGER NOT NULL,
        byte_size INTEGER NOT NULL,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL
      , created_by TEXT REFERENCES users(id), package_meta TEXT, capabilities TEXT NOT NULL DEFAULT '{}');
CREATE TABLE users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        auth_provider TEXT NOT NULL,
        provider_subject TEXT NOT NULL,
        email TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0,
        display_name TEXT,
        avatar_url TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_login_at INTEGER
      , disabled_at INTEGER, disabled_reason TEXT, public_display_name TEXT, guest_since BIGINT);
CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        oidc_sid TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        absolute_expires_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        revoked_at INTEGER,
        ip TEXT,
        user_agent TEXT
      );
CREATE TABLE oidc_flows (
        flow_id TEXT PRIMARY KEY,
        verifier TEXT NOT NULL,
        nonce TEXT NOT NULL,
        return_to TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      );
CREATE TABLE publish_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      );
CREATE TABLE device_grants (
        device_code TEXT PRIMARY KEY,
        user_code TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','consumed')),
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      );
CREATE TABLE oauth_clients (
        id TEXT PRIMARY KEY,
        secret_hash TEXT,
        name TEXT NOT NULL,
        redirect_uris TEXT NOT NULL,
        token_endpoint_auth_method TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      );
CREATE TABLE oauth_authorizations (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        client_name TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        scope TEXT NOT NULL,
        state TEXT,
        code_challenge TEXT NOT NULL,
        resource TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT,
        grant_id TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        approved_at INTEGER,
        consumed_at INTEGER
      );
CREATE TABLE oauth_tokens (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
        grant_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        client_id TEXT NOT NULL,
        client_name TEXT NOT NULL,
        scope TEXT NOT NULL,
        resource TEXT NOT NULL,
        grant_created_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        absolute_expires_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      );
CREATE TABLE upload_sessions (
        version_id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        target_slug TEXT,
        title TEXT,
        owner_key TEXT NOT NULL,
        files TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      , tenant_id TEXT, package_options TEXT, package_lease TEXT, package_lease_until BIGINT);
CREATE TABLE admin_log (
        id TEXT PRIMARY KEY,
        actor_kind TEXT NOT NULL,
        actor_user_id TEXT,
        action TEXT NOT NULL,
        target_kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        reason TEXT,
        ip TEXT,
        created_at INTEGER NOT NULL
      );
CREATE TABLE settings (
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        updated_by TEXT,
        PRIMARY KEY (scope, key)
      );
CREATE TABLE site_texts (
        site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
        version_id TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        chars INTEGER NOT NULL,
        extracted_at INTEGER NOT NULL
      , extractor_version INTEGER NOT NULL DEFAULT 0);
CREATE VIRTUAL TABLE site_texts_fts USING fts5(site_id UNINDEXED, title_tokens, body_tokens);
CREATE TABLE site_shares (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        policy TEXT NOT NULL CHECK (policy IN ('public','login','people','passcode')),
        passcode_hash TEXT,
        label TEXT,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_anon TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        revoked_at INTEGER,
        mode TEXT NOT NULL DEFAULT 'view' CHECK (mode IN ('view','comment','edit')), version_id TEXT REFERENCES versions(id), token TEXT, source TEXT, revision BIGINT NOT NULL DEFAULT 0, access_revision BIGINT NOT NULL DEFAULT 0);
CREATE TABLE share_grants (
        share_id TEXT NOT NULL REFERENCES site_shares(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        email TEXT,
        granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        granted_at INTEGER NOT NULL,
        CHECK ((user_id IS NULL) <> (email IS NULL))
      );
CREATE TABLE share_views (
        share_id TEXT NOT NULL REFERENCES site_shares(id) ON DELETE CASCADE,
        site_id TEXT NOT NULL,
        user_id TEXT,
        anon_id TEXT,
        ip TEXT,
        user_agent TEXT,
        viewed_at INTEGER NOT NULL
      );
CREATE TABLE site_views (
        site_id TEXT NOT NULL,
        user_id TEXT,
        anon_id TEXT,
        ip TEXT,
        user_agent TEXT,
        viewed_at INTEGER NOT NULL
      );
CREATE TABLE archived_view_counts (site_id TEXT PRIMARY KEY, opens BIGINT NOT NULL DEFAULT 0);
CREATE TABLE builds (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL,
        expected_version_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','superseded','cancelled')),
        detected_kind TEXT,
        log TEXT NOT NULL DEFAULT '',
        degradations TEXT NOT NULL DEFAULT '[]',
        lease_owner TEXT,
        lease_expires_at INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
CREATE TABLE audit_log (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        version_id TEXT,
        action TEXT NOT NULL,
        editor_kind TEXT NOT NULL,
        actor_user_id TEXT,
        actor_anon_id TEXT,
        method TEXT,
        ip TEXT,
        user_agent TEXT,
        created_at INTEGER NOT NULL
      );
CREATE TABLE folders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        sort INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
CREATE TABLE folder_assignments (
        user_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        folder_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, site_id)
      );
CREATE TABLE publish_operations (
    id TEXT PRIMARY KEY,
    owner_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    state TEXT NOT NULL,
    lease TEXT NOT NULL,
    lease_until BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    result TEXT,
    http_status INTEGER,
    client_fingerprint TEXT
  );
CREATE TABLE preview_secret (
    id TEXT PRIMARY KEY CHECK (id='active'),
    secret TEXT NOT NULL,
    revision TEXT NOT NULL,
    updated_at BIGINT NOT NULL
  );
CREATE TABLE tenants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    disabled_at BIGINT
  , slug TEXT);
CREATE TABLE tenant_members (
    tenant_id TEXT NOT NULL REFERENCES tenants(id),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(tenant_id,user_id)
  );
CREATE TABLE rbac_audit (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    actor_id TEXT,
    action TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
CREATE TABLE comment_secrets (id TEXT PRIMARY KEY, secret TEXT NOT NULL);
CREATE TABLE site_comment_settings (site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE, main_policy TEXT NOT NULL DEFAULT 'login' CHECK(main_policy IN ('off','login','members')), updated_by TEXT REFERENCES users(id), updated_at BIGINT NOT NULL, reader_access INTEGER NOT NULL DEFAULT 0 CHECK(reader_access IN (0,1)));
CREATE TABLE comment_spaces (id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, version_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('main','share')), share_id TEXT, created_at BIGINT NOT NULL, FOREIGN KEY(site_id,version_id) REFERENCES versions(site_id,id) ON DELETE CASCADE, FOREIGN KEY(site_id,share_id) REFERENCES site_shares(site_id,id) ON DELETE CASCADE, CHECK((kind='main' AND share_id IS NULL) OR (kind='share' AND share_id IS NOT NULL)));
CREATE TABLE comment_threads (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES comment_spaces(id) ON DELETE CASCADE, created_by TEXT NOT NULL REFERENCES users(id), anchor JSONB NOT NULL, context_snapshot JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')), resolved_by TEXT REFERENCES users(id), resolved_at BIGINT, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, result_version_id TEXT REFERENCES versions(id) ON DELETE SET NULL, result_associated_by TEXT, result_associated_at BIGINT, result_actor_kind TEXT, CHECK((status='open' AND resolved_by IS NULL AND resolved_at IS NULL) OR (status='resolved' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL)));
CREATE TABLE comment_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE, author_user_id TEXT NOT NULL REFERENCES users(id), is_root INTEGER NOT NULL CHECK(is_root IN (0,1)), body TEXT, client_request_id TEXT NOT NULL, request_fingerprint TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), created_at BIGINT NOT NULL, edited_at BIGINT, deleted_at BIGINT, deleted_by TEXT REFERENCES users(id), rich_content JSONB, UNIQUE(author_user_id,client_request_id), CHECK((deleted_at IS NULL AND deleted_by IS NULL AND body IS NOT NULL AND length(trim(body))>0) OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL AND body IS NULL)));
CREATE TABLE comment_context_assets (id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES comment_messages(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('region_image','page_image')), storage_key TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png','image/jpeg','image/webp')), byte_size BIGINT NOT NULL CHECK(byte_size>0), pixel_width INTEGER NOT NULL CHECK(pixel_width>0), pixel_height INTEGER NOT NULL CHECK(pixel_height>0), sha256 TEXT NOT NULL, created_at BIGINT NOT NULL, deleted_at BIGINT);
CREATE TABLE reactions (id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, message_id TEXT REFERENCES comment_messages(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind='like'), user_id TEXT REFERENCES users(id), anonymous_actor_hash TEXT, created_at BIGINT NOT NULL, CHECK((user_id IS NOT NULL AND anonymous_actor_hash IS NULL) OR (user_id IS NULL AND anonymous_actor_hash IS NOT NULL AND message_id IS NULL)));
CREATE TABLE comment_reactions (message_id TEXT NOT NULL REFERENCES comment_messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, emoji TEXT NOT NULL CHECK(length(emoji) BETWEEN 1 AND 128), created_at BIGINT NOT NULL, PRIMARY KEY(message_id,user_id,emoji));
CREATE TABLE comment_read_scopes (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, scope_key TEXT NOT NULL, read_through BIGINT NOT NULL, PRIMARY KEY(user_id,site_id,scope_key));
CREATE TABLE comment_read_messages (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, message_id TEXT NOT NULL REFERENCES comment_messages(id) ON DELETE CASCADE, PRIMARY KEY(user_id,message_id));
CREATE TABLE permissions (code TEXT PRIMARY KEY, resource_type TEXT NOT NULL CHECK(resource_type IN ('platform','tenant','site')), description TEXT NOT NULL);
CREATE TABLE roles (id TEXT PRIMARY KEY, code TEXT NOT NULL, resource_type TEXT NOT NULL CHECK(resource_type IN ('platform','tenant','site')), tenant_id TEXT REFERENCES tenants(id), is_builtin BOOLEAN NOT NULL, description TEXT NOT NULL, created_at BIGINT NOT NULL, CHECK ((is_builtin=TRUE AND tenant_id IS NULL) OR (is_builtin=FALSE AND tenant_id IS NOT NULL)), UNIQUE(id,resource_type));
CREATE TABLE role_permissions (role_id TEXT NOT NULL REFERENCES roles(id), permission_code TEXT NOT NULL REFERENCES permissions(code), PRIMARY KEY(role_id,permission_code));
CREATE TABLE role_bindings (
 id TEXT PRIMARY KEY,
 subject_type TEXT NOT NULL CHECK(subject_type IN ('user','tenant','everyone')),
 subject_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
 subject_tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
 resource_type TEXT NOT NULL CHECK(resource_type IN ('tenant','site')),
 resource_tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
 resource_site_id TEXT REFERENCES sites(id) ON DELETE CASCADE,
 role_id TEXT NOT NULL,
 created_by TEXT,
 created_at BIGINT NOT NULL,
 updated_at BIGINT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 FOREIGN KEY(role_id,resource_type) REFERENCES roles(id,resource_type),
 CHECK ((subject_type='user' AND subject_user_id IS NOT NULL AND subject_tenant_id IS NULL) OR (subject_type='tenant' AND subject_user_id IS NULL AND subject_tenant_id IS NOT NULL) OR (subject_type='everyone' AND subject_user_id IS NULL AND subject_tenant_id IS NULL)),
 CHECK ((resource_type='tenant' AND resource_tenant_id IS NOT NULL AND resource_site_id IS NULL AND subject_type='user' AND role_id='tenant-admin') OR (resource_type='site' AND resource_tenant_id IS NULL AND resource_site_id IS NOT NULL AND role_id IN ('site-admin','editor','commenter','viewer'))),
 CHECK(subject_type<>'everyone' OR role_id<>'site-admin')
 );
CREATE TABLE comment_attachments (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, version_id TEXT NOT NULL, share_id TEXT, owner_id TEXT NOT NULL, message_id TEXT, name TEXT NOT NULL, mime_type TEXT NOT NULL, byte_size BIGINT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, created_at BIGINT NOT NULL, ready INTEGER NOT NULL DEFAULT 0, deleted_at BIGINT);
CREATE TABLE comment_subscriptions (thread_id TEXT NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL CHECK(state IN ('following','unfollowed')), source TEXT NOT NULL CHECK(source IN ('create','reply','manual')), created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY(thread_id,user_id));
CREATE TABLE share_access_receipts (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, space_id TEXT NOT NULL REFERENCES comment_spaces(id) ON DELETE CASCADE, tenant_id TEXT NOT NULL REFERENCES tenants(id), access_revision BIGINT NOT NULL, verified_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, revoked_at BIGINT, PRIMARY KEY(user_id,space_id));
CREATE TABLE "notification_events" (id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('comment.reply_created','comment.mentioned')), message_id TEXT NOT NULL REFERENCES comment_messages(id) ON DELETE CASCADE, actor_user_id TEXT NOT NULL REFERENCES users(id), actor_kind TEXT NOT NULL CHECK(actor_kind IN ('user','agent')), created_at BIGINT NOT NULL, UNIQUE(type,message_id));
CREATE TABLE "user_notifications" (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES "notification_events"(id) ON DELETE CASCADE, recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT NOT NULL DEFAULT 'following', read_at BIGINT, created_at BIGINT NOT NULL, UNIQUE(event_id,recipient_user_id));
CREATE TABLE comment_mentions (message_id TEXT NOT NULL REFERENCES comment_messages(id) ON DELETE CASCADE, mentioned_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at BIGINT NOT NULL, removed_at BIGINT, PRIMARY KEY(message_id,mentioned_user_id));
CREATE TABLE sharing_defaults (tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, user_id TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL CHECK(audience IN ('private','tenant','login','anyone','public')), comments INTEGER NOT NULL CHECK(comments IN (0,1)), updated_at BIGINT NOT NULL, PRIMARY KEY(tenant_id,user_id));
CREATE TABLE sharing_scopes (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE, token TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), audience TEXT NOT NULL CHECK(audience IN ('private','tenant','login','anyone','public')), comments INTEGER NOT NULL CHECK(comments IN (0,1)), revision INTEGER NOT NULL DEFAULT 1, updated_at BIGINT NOT NULL);
CREATE TABLE package_jobs (
    version_id TEXT PRIMARY KEY, owner_key TEXT NOT NULL, payload TEXT NOT NULL, title TEXT, target_slug TEXT,
    state TEXT NOT NULL, stage TEXT NOT NULL, processed INTEGER NOT NULL DEFAULT 0,
    total INTEGER, attempts INTEGER NOT NULL DEFAULT 0, retryable INTEGER NOT NULL DEFAULT 0,
    error TEXT, result TEXT, lease TEXT, lease_until BIGINT NOT NULL DEFAULT 0,
    available_at BIGINT NOT NULL, created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL);
CREATE TABLE "site_sharing_state" (site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE, owner_id TEXT REFERENCES users(id) ON DELETE CASCADE, audience TEXT NOT NULL CHECK(audience IN ('private','tenant','login','anyone','public','passcode')), comments INTEGER NOT NULL CHECK(comments IN (0,1)), source TEXT NOT NULL CHECK(source IN ('default','manual','folder','all')), source_id TEXT REFERENCES sharing_scopes(id) ON DELETE SET NULL, revision INTEGER NOT NULL DEFAULT 1, pending INTEGER NOT NULL DEFAULT 0 CHECK(pending IN (0,1)), updated_at BIGINT NOT NULL);
CREATE TABLE main_passcode_secret (id TEXT PRIMARY KEY, secret TEXT NOT NULL);
CREATE TABLE main_link_passcodes (site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE, id TEXT NOT NULL, ciphertext TEXT NOT NULL, passcode_hash TEXT NOT NULL);
CREATE TABLE user_site_pins (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    pinned_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, site_id)
  );
CREATE TABLE tag_groups (
    name TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
  );
CREATE TABLE site_tags (
    site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    added_at BIGINT NOT NULL,
    PRIMARY KEY (site_id, tag)
  );
CREATE TABLE site_thumbnails (
    site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ready', 'failed')),
    content_type TEXT,
    failed_version_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    updated_at BIGINT NOT NULL
  , preview_revision INTEGER NOT NULL DEFAULT 0, data_digest TEXT, data_snapshot TEXT, failed_data_snapshot TEXT);
CREATE TABLE site_details (
    site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_at BIGINT NOT NULL
  );
CREATE TABLE site_previews (
    site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('default', 'card', 'auto', 'html', 'png', 'page')),
    body TEXT NOT NULL,
    revision INTEGER NOT NULL,
    updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_at BIGINT NOT NULL
  );
CREATE TABLE oauth_assertion_jtis (
    id TEXT PRIMARY KEY,
    expires_at BIGINT NOT NULL
  );
CREATE TABLE upload_handoffs (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL,
    owner_key TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    created_ip TEXT,
    used_at BIGINT,
    used_ip TEXT,
    used_user_agent TEXT,
    outcome TEXT,
    bytes BIGINT,
    sha256 TEXT
  );
CREATE TABLE s3_indexed_versions (
    site_id TEXT NOT NULL, version_id TEXT PRIMARY KEY, cleanup_after BIGINT, retry_after BIGINT);
CREATE TABLE s3_pack_leases (
    site_id TEXT NOT NULL, path TEXT NOT NULL, lease TEXT NOT NULL, lease_until BIGINT NOT NULL, PRIMARY KEY(site_id,path));
CREATE TABLE s3_packs (
    site_id TEXT NOT NULL, pack_id TEXT NOT NULL, created_at BIGINT NOT NULL, PRIMARY KEY(site_id,pack_id));
CREATE TABLE s3_content (
    site_id TEXT NOT NULL, digest TEXT NOT NULL, size_bytes BIGINT NOT NULL,
    pack_id TEXT, object_id TEXT, cleanup_after BIGINT, attempted_at BIGINT,
    PRIMARY KEY(site_id,digest));
CREATE TABLE s3_version_files (
    site_id TEXT NOT NULL, version_id TEXT NOT NULL, path TEXT NOT NULL, digest TEXT NOT NULL,
    written_at BIGINT NOT NULL, PRIMARY KEY(site_id,version_id,path),
    FOREIGN KEY(site_id,digest) REFERENCES s3_content(site_id,digest));
CREATE TABLE site_data (
    site_id TEXT PRIMARY KEY NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    generation BIGINT NOT NULL CHECK (generation > 0),
    object_key TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    byte_size BIGINT NOT NULL CHECK (byte_size >= 0),
    doc_count INTEGER NOT NULL CHECK (doc_count >= 0),
    updated_at TEXT NOT NULL,
    updated_by TEXT
  );
CREATE TABLE artifact_data_identity_secret (id TEXT PRIMARY KEY CHECK(id='active'), secret TEXT NOT NULL);
CREATE TABLE site_connectors (
    site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    sealed BLOB,
    wrapped_key BLOB,
    key_version TEXT,
    hint TEXT,
    added_by TEXT,
    added_at TEXT,
    approved_hash TEXT,
    state TEXT NOT NULL CHECK (state IN ('needs_key', 'live', 'needs_approval', 'stopped')),
    stopped_reason TEXT,
    next_run_at TEXT,
    last_run_at TEXT,
    last_result TEXT,
    failures INTEGER NOT NULL DEFAULT 0,
    lease TEXT,
    lease_until TEXT, manual_run_at BIGINT, last_trigger TEXT,
    PRIMARY KEY (site_id, name)
  );
CREATE TABLE connector_model_usage (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL,
  tokens INTEGER NOT NULL,
  PRIMARY KEY (site_id, name)
);
CREATE TABLE texts (
    hash TEXT PRIMARY KEY,
    extractor_version INTEGER NOT NULL,
    chars INTEGER NOT NULL,
    truncated INTEGER NOT NULL CHECK (truncated IN (0, 1)),
    body TEXT NOT NULL
  );
CREATE TABLE site_files (
    site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    hash TEXT NOT NULL REFERENCES texts(hash),
    digest TEXT NOT NULL,
    bytes BIGINT NOT NULL,
    chars INTEGER NOT NULL,
    gate TEXT NOT NULL CHECK (gate IN ('text', 'source')),
    PRIMARY KEY (site_id, kind, path)
  );
CREATE TABLE site_index (
    site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL,
    data_generation BIGINT,
    extractor_version INTEGER NOT NULL,
    indexed_at BIGINT NOT NULL,
    text_limit BIGINT NOT NULL,
    artifact_limit BIGINT NOT NULL
  );
CREATE VIRTUAL TABLE texts_fts USING fts5(tokens, content='', contentless_delete=1, detail=none);
CREATE TABLE connector_google_oauth (
     site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     state_hash TEXT NOT NULL UNIQUE,
     session_id TEXT NOT NULL,
     declaration_hash TEXT NOT NULL,
     verifier TEXT NOT NULL,
     expires_at BIGINT NOT NULL,
     claimed INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (site_id, name)
   );
CREATE VIEW authorization_tenant_members AS SELECT m.tenant_id,m.user_id,CASE WHEN EXISTS(SELECT 1 FROM role_bindings b WHERE b.resource_tenant_id=m.tenant_id AND b.subject_user_id=m.user_id AND b.role_id='tenant-admin') THEN 'admin' ELSE 'member' END AS role FROM tenant_members m;
CREATE VIEW authorization_site_members AS
    SELECT b.resource_site_id AS site_id,u.id AS user_id,CASE WHEN b.role_id='site-admin' THEN 'admin' ELSE b.role_id END AS role,b.created_by AS granted_by,b.created_at AS granted_at,b.id AS binding_id,b.subject_type
    FROM role_bindings b JOIN sites s ON s.id=b.resource_site_id JOIN tenants t ON t.id=s.tenant_id
    JOIN users u ON u.id=b.subject_user_id JOIN tenant_members m ON m.tenant_id=s.tenant_id AND m.user_id=u.id
    WHERE b.subject_type='user' AND t.disabled_at IS NULL AND u.disabled_at IS NULL AND u.guest_since IS NULL
    UNION ALL
    SELECT b.resource_site_id,u.id,CASE WHEN b.role_id='site-admin' THEN 'admin' ELSE b.role_id END,b.created_by,b.created_at,b.id,b.subject_type
    FROM role_bindings b JOIN sites s ON s.id=b.resource_site_id AND s.tenant_id=b.subject_tenant_id JOIN tenants t ON t.id=s.tenant_id
    JOIN tenant_members m ON m.tenant_id=b.subject_tenant_id JOIN users u ON u.id=m.user_id
    WHERE b.subject_type='tenant' AND t.disabled_at IS NULL AND u.disabled_at IS NULL AND u.guest_since IS NULL
    UNION ALL
    SELECT b.resource_site_id,u.id,b.role_id,b.created_by,b.created_at,b.id,b.subject_type
    FROM role_bindings b JOIN sites s ON s.id=b.resource_site_id JOIN tenants t ON t.id=s.tenant_id
    JOIN users u ON u.disabled_at IS NULL AND u.guest_since IS NULL
    WHERE b.subject_type='everyone' AND t.disabled_at IS NULL AND s.taken_down_at IS NULL;
CREATE INDEX idx_versions_site ON versions(site_id, created_at DESC);
CREATE INDEX idx_sites_updated ON sites(deleted_at, updated_at DESC);
CREATE UNIQUE INDEX uq_users_provider ON users(auth_provider, provider_subject);
CREATE INDEX idx_users_email ON users(lower(email));
CREATE INDEX idx_sessions_expiry ON sessions(expires_at) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions_user ON sessions(user_id, created_at DESC);
CREATE INDEX idx_sessions_sid ON sessions(oidc_sid) WHERE oidc_sid IS NOT NULL;
CREATE INDEX idx_oidc_flows_expiry ON oidc_flows(expires_at);
CREATE INDEX idx_publish_tokens_user ON publish_tokens(user_id, created_at DESC);
CREATE UNIQUE INDEX uq_oauth_authorizations_code ON oauth_authorizations(code_hash) WHERE code_hash IS NOT NULL;
CREATE INDEX idx_oauth_authorizations_expiry ON oauth_authorizations(expires_at);
CREATE INDEX idx_oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX idx_oauth_tokens_user ON oauth_tokens(user_id, created_at DESC);
CREATE INDEX idx_oauth_tokens_expiry ON oauth_tokens(expires_at);
CREATE INDEX idx_admin_log_created ON admin_log(created_at DESC);
CREATE INDEX idx_admin_log_target ON admin_log(target_id, created_at DESC);
CREATE INDEX idx_shares_site ON site_shares(site_id, created_at DESC);
CREATE INDEX idx_shares_creator ON site_shares(created_by);
CREATE INDEX idx_shares_anon_creator ON site_shares(created_anon);
CREATE UNIQUE INDEX uq_share_grants_user ON share_grants(share_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_share_grants_email ON share_grants(share_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX idx_share_views_site ON share_views(site_id, viewed_at DESC);
CREATE INDEX idx_share_views_prune ON share_views(viewed_at);
CREATE INDEX idx_site_views_site ON site_views(site_id, viewed_at DESC);
CREATE INDEX idx_site_views_prune ON site_views(viewed_at);
CREATE INDEX idx_site_views_reader ON site_views (site_id, (COALESCE('u:' || user_id, 'a:' || anon_id, 'i:' || ip)), viewed_at DESC);
CREATE INDEX idx_share_views_reader ON share_views (site_id, (COALESCE('u:' || user_id, 'a:' || anon_id, 'i:' || ip)), viewed_at DESC);
CREATE INDEX idx_share_views_link ON share_views (share_id, viewed_at DESC);
CREATE INDEX idx_builds_claimable ON builds(status, lease_expires_at, created_at);
CREATE INDEX idx_builds_site ON builds(site_id, created_at DESC);
CREATE INDEX idx_audit_site ON audit_log(site_id, created_at DESC);
CREATE INDEX idx_audit_actor ON audit_log(actor_user_id, created_at DESC);
CREATE INDEX idx_folders_user ON folders(user_id, sort, created_at);
CREATE INDEX idx_folder_assignments_folder ON folder_assignments(folder_id);
CREATE INDEX idx_sites_owner ON sites(owner_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_sites_anon_owner ON sites(anon_owner_id) WHERE anon_owner_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX idx_publish_operations_expiry ON publish_operations(expires_at);
CREATE INDEX idx_audit_log_retention ON audit_log(created_at,id);
CREATE INDEX idx_admin_log_retention ON admin_log(created_at,id);
CREATE INDEX idx_rbac_audit_retention ON rbac_audit(created_at,id);
CREATE INDEX idx_sites_tenant ON sites(tenant_id,updated_at);
CREATE INDEX idx_tenant_members_user ON tenant_members(user_id,tenant_id);
CREATE UNIQUE INDEX idx_versions_site_identity ON versions(site_id,id);
CREATE UNIQUE INDEX idx_shares_site_identity ON site_shares(site_id,id);
CREATE UNIQUE INDEX idx_comment_main_space ON comment_spaces(site_id,version_id) WHERE kind='main';
CREATE UNIQUE INDEX idx_comment_share_space ON comment_spaces(share_id,version_id) WHERE kind='share';
CREATE INDEX idx_comment_activity ON comment_threads(space_id,updated_at DESC,id DESC);
CREATE INDEX idx_comment_status ON comment_threads(space_id,status,updated_at DESC,id DESC);
CREATE UNIQUE INDEX idx_comment_root ON comment_messages(thread_id) WHERE is_root=1;
CREATE INDEX idx_comment_messages ON comment_messages(thread_id,created_at,id);
CREATE INDEX idx_comment_assets_message ON comment_context_assets(message_id);
CREATE UNIQUE INDEX idx_site_like_user ON reactions(site_id,user_id) WHERE message_id IS NULL AND user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_site_like_anon ON reactions(site_id,anonymous_actor_hash) WHERE message_id IS NULL AND anonymous_actor_hash IS NOT NULL;
CREATE UNIQUE INDEX idx_message_like_user ON reactions(message_id,user_id) WHERE message_id IS NOT NULL;
CREATE INDEX comment_threads_creation ON comment_threads(space_id,created_at,id);
CREATE INDEX comment_threads_author ON comment_threads(created_by,space_id,created_at,id);
CREATE INDEX idx_comment_receipt_message ON comment_read_messages(message_id,user_id);
CREATE INDEX idx_comment_unread_time ON comment_messages(created_at,id);
CREATE UNIQUE INDEX roles_builtin_code ON roles(code) WHERE tenant_id IS NULL;
CREATE UNIQUE INDEX roles_tenant_code ON roles(tenant_id,code) WHERE tenant_id IS NOT NULL;
CREATE UNIQUE INDEX binding_identity ON role_bindings(resource_type,COALESCE(resource_tenant_id,resource_site_id),subject_type,COALESCE(subject_user_id,subject_tenant_id,''));
CREATE INDEX binding_user ON role_bindings(subject_user_id,resource_site_id);
CREATE INDEX binding_tenant ON role_bindings(subject_tenant_id,resource_site_id);
CREATE INDEX binding_site ON role_bindings(resource_site_id);
CREATE INDEX binding_organization ON role_bindings(resource_tenant_id);
CREATE INDEX idx_comment_attachments_message ON comment_attachments(message_id);
CREATE INDEX idx_comment_attachments_cleanup ON comment_attachments(deleted_at,created_at);
CREATE INDEX comment_messages_participant ON comment_messages(author_user_id,thread_id);
CREATE INDEX share_receipts_expiry ON share_access_receipts(expires_at);
CREATE INDEX notification_inbox ON user_notifications(recipient_user_id,created_at DESC,id DESC);
CREATE INDEX notification_unread ON user_notifications(recipient_user_id,created_at DESC) WHERE read_at IS NULL;
CREATE INDEX comment_mentions_recipient ON comment_mentions(mentioned_user_id,message_id) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX tenants_slug_unique ON tenants (LOWER(COALESCE(slug,id)));
CREATE UNIQUE INDEX sharing_scope_owner ON sharing_scopes(owner_id,COALESCE(folder_id,''));
CREATE INDEX package_jobs_pending ON package_jobs(state,available_at,lease_until);
CREATE INDEX package_jobs_owner ON package_jobs(owner_key,created_at);
CREATE INDEX sharing_state_source ON site_sharing_state(source_id);
CREATE INDEX idx_user_site_pins_user_time ON user_site_pins (user_id, pinned_at DESC);
CREATE INDEX idx_site_tags_tag ON site_tags (tag);
CREATE INDEX idx_oauth_assertion_jtis_expiry ON oauth_assertion_jtis (expires_at);
CREATE INDEX idx_users_guest ON users (guest_since);
CREATE INDEX idx_upload_handoffs_version ON upload_handoffs (version_id);
CREATE INDEX idx_upload_handoffs_created ON upload_handoffs (created_at);
CREATE INDEX idx_s3_file_content ON s3_version_files(site_id,digest);
CREATE INDEX idx_s3_pack_queue ON s3_content(attempted_at) WHERE pack_id IS NULL;
CREATE INDEX idx_sites_data_retention ON sites(id) WHERE has_data_upload AND deleted_at IS NULL;
CREATE INDEX idx_site_files_hash ON site_files(hash);
CREATE INDEX connector_google_oauth_expiry_idx ON connector_google_oauth(expires_at);
CREATE TRIGGER sites_tenant_insert BEFORE INSERT ON sites
      WHEN  NOT EXISTS (SELECT 1 FROM tenants WHERE id=NEW.tenant_id)
      BEGIN SELECT RAISE(ABORT, 'Invalid site tenant'); END;
CREATE TRIGGER shares_version_insert BEFORE INSERT ON site_shares
      WHEN
        NEW.version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM versions WHERE site_id=NEW.site_id AND id=NEW.version_id)
      BEGIN SELECT RAISE(ABORT, 'Share version belongs to another site'); END;
CREATE TRIGGER official_version_insert BEFORE INSERT ON sites
      WHEN
        NEW.official_version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM versions WHERE site_id=NEW.id AND id=NEW.official_version_id)
      BEGIN SELECT RAISE(ABORT, 'Official version belongs to another site'); END;
CREATE TRIGGER sites_tenant_update BEFORE UPDATE OF tenant_id ON sites
      WHEN NEW.tenant_id IS NOT OLD.tenant_id AND NOT EXISTS (SELECT 1 FROM tenants WHERE id=NEW.tenant_id)
      BEGIN SELECT RAISE(ABORT, 'Invalid site tenant'); END;
CREATE TRIGGER shares_version_update BEFORE UPDATE OF site_id, version_id ON site_shares
      WHEN (NEW.site_id IS NOT OLD.site_id OR NEW.version_id IS NOT OLD.version_id) AND
        NEW.version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM versions WHERE site_id=NEW.site_id AND id=NEW.version_id)
      BEGIN SELECT RAISE(ABORT, 'Share version belongs to another site'); END;
CREATE TRIGGER official_version_update BEFORE UPDATE OF id, official_version_id ON sites
      WHEN (NEW.id IS NOT OLD.id OR NEW.official_version_id IS NOT OLD.official_version_id) AND
        NEW.official_version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM versions WHERE site_id=NEW.id AND id=NEW.official_version_id)
      BEGIN SELECT RAISE(ABORT, 'Official version belongs to another site'); END;
CREATE TRIGGER thumbnail_data_reset AFTER DELETE ON site_data BEGIN
    UPDATE sites SET thumbnail_data_epoch = thumbnail_data_epoch + 1 WHERE id = OLD.site_id;
  END;
CREATE TRIGGER texts_delete_fts AFTER DELETE ON texts BEGIN
    DELETE FROM texts_fts WHERE rowid=old.rowid;
  END;
${tenants}
${permissions}
INSERT INTO roles VALUES ('platform-admin', 'platform-admin', 'platform', NULL, 1, 'platform-admin', 0);
INSERT INTO roles VALUES ('tenant-admin', 'tenant-admin', 'tenant', NULL, 1, 'tenant-admin', 0);
INSERT INTO roles VALUES ('tenant-member', 'tenant-member', 'tenant', NULL, 1, 'tenant-member', 0);
INSERT INTO roles VALUES ('owner', 'owner', 'site', NULL, 1, 'owner', 0);
INSERT INTO roles VALUES ('site-admin', 'site-admin', 'site', NULL, 1, 'site-admin', 0);
INSERT INTO roles VALUES ('editor', 'editor', 'site', NULL, 1, 'editor', 0);
INSERT INTO roles VALUES ('commenter', 'commenter', 'site', NULL, 1, 'commenter', 0);
INSERT INTO roles VALUES ('viewer', 'viewer', 'site', NULL, 1, 'viewer', 0);
${rolePermissions}
INSERT INTO tag_groups VALUES ('project', 'Project', 0, 0);
INSERT INTO tag_groups VALUES ('type', 'Type', 1, 0);
`;
