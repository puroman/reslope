import { permissions, tenants, rolePermissions } from "./schema-seed";

export const schema = String.raw`
CREATE FUNCTION advance_thumbnail_data_epoch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      UPDATE sites SET thumbnail_data_epoch = thumbnail_data_epoch + 1 WHERE id = OLD.site_id;
      RETURN OLD;
    END;
  $$;
CREATE TABLE admin_log (
    id text NOT NULL,
    actor_kind text NOT NULL,
    actor_user_id text,
    action text NOT NULL,
    target_kind text NOT NULL,
    target_id text NOT NULL,
    reason text,
    ip text,
    created_at bigint NOT NULL
);
CREATE TABLE archived_view_counts (
    site_id text NOT NULL,
    opens bigint DEFAULT 0 NOT NULL
);
CREATE TABLE artifact_data_identity_secret (
    id text NOT NULL,
    secret text NOT NULL,
    CONSTRAINT artifact_data_identity_secret_id_check CHECK ((id = 'active'::text))
);
CREATE TABLE audit_log (
    id text NOT NULL,
    site_id text NOT NULL,
    version_id text,
    action text NOT NULL,
    editor_kind text NOT NULL,
    actor_user_id text,
    actor_anon_id text,
    method text,
    ip text,
    user_agent text,
    created_at bigint NOT NULL,
    seq bigint NOT NULL
);
CREATE SEQUENCE audit_log_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE audit_log_seq_seq OWNED BY audit_log.seq;
CREATE TABLE role_bindings (
    id text NOT NULL,
    subject_type text NOT NULL,
    subject_user_id text,
    subject_tenant_id text,
    resource_type text NOT NULL,
    resource_tenant_id text,
    resource_site_id text,
    role_id text NOT NULL,
    created_by text,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT role_bindings_check CHECK ((((subject_type = 'user'::text) AND (subject_user_id IS NOT NULL) AND (subject_tenant_id IS NULL)) OR ((subject_type = 'tenant'::text) AND (subject_user_id IS NULL) AND (subject_tenant_id IS NOT NULL)) OR ((subject_type = 'everyone'::text) AND (subject_user_id IS NULL) AND (subject_tenant_id IS NULL)))),
    CONSTRAINT role_bindings_check1 CHECK ((((resource_type = 'tenant'::text) AND (resource_tenant_id IS NOT NULL) AND (resource_site_id IS NULL) AND (subject_type = 'user'::text) AND (role_id = 'tenant-admin'::text)) OR ((resource_type = 'site'::text) AND (resource_tenant_id IS NULL) AND (resource_site_id IS NOT NULL) AND (role_id = ANY (ARRAY['site-admin'::text, 'editor'::text, 'commenter'::text, 'viewer'::text]))))),
    CONSTRAINT role_bindings_check2 CHECK (((subject_type <> 'everyone'::text) OR (role_id <> 'site-admin'::text))),
    CONSTRAINT role_bindings_resource_type_check CHECK ((resource_type = ANY (ARRAY['tenant'::text, 'site'::text]))),
    CONSTRAINT role_bindings_revision_check CHECK ((revision > 0)),
    CONSTRAINT role_bindings_subject_type_check CHECK ((subject_type = ANY (ARRAY['user'::text, 'tenant'::text, 'everyone'::text])))
);
CREATE TABLE sites (
    id text NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    kind text NOT NULL,
    current_version_id text,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    deleted_at bigint,
    edit_token text,
    owner_id text,
    visibility text DEFAULT 'public'::text NOT NULL,
    anon_owner_id text,
    taken_down_at bigint,
    taken_down_reason text,
    purged_at bigint,
    tenant_id text DEFAULT 'anonymous'::text NOT NULL,
    official_version_id text,
    official_set_at bigint,
    official_set_by text,
    official_revision bigint DEFAULT 0 NOT NULL,
    has_data_upload boolean DEFAULT false NOT NULL,
    purge_started_at bigint,
    thumbnail_data_epoch bigint DEFAULT 0 NOT NULL,
    data_copy_allowed boolean DEFAULT true NOT NULL,
    connector_manual_run_at bigint,
    lifecycle_state text DEFAULT 'active'::text NOT NULL,
    lifecycle_reason text,
    lifecycle_replacement_id text,
    lifecycle_revision bigint DEFAULT 0 NOT NULL,
    draft boolean DEFAULT false NOT NULL,
    CONSTRAINT sites_lifecycle_state_check CHECK ((lifecycle_state = ANY (ARRAY['active'::text, 'retired'::text, 'superseded'::text])))
);
CREATE TABLE tenant_members (
    tenant_id text NOT NULL,
    user_id text NOT NULL
);
CREATE TABLE tenants (
    id text NOT NULL,
    name text NOT NULL,
    disabled_at bigint,
    slug text
);
CREATE TABLE users (
    id text NOT NULL,
    tenant_id text,
    auth_provider text NOT NULL,
    provider_subject text NOT NULL,
    email text,
    email_verified boolean DEFAULT false NOT NULL,
    display_name text,
    avatar_url text,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    last_login_at bigint,
    disabled_at bigint,
    disabled_reason text,
    public_display_name text,
    guest_since bigint
);
CREATE VIEW authorization_site_members AS
 SELECT b.resource_site_id AS site_id,
    u.id AS user_id,
        CASE
            WHEN (b.role_id = 'site-admin'::text) THEN 'admin'::text
            ELSE b.role_id
        END AS role,
    b.created_by AS granted_by,
    b.created_at AS granted_at,
    b.id AS binding_id,
    b.subject_type
   FROM ((((role_bindings b
     JOIN sites s ON ((s.id = b.resource_site_id)))
     JOIN tenants t ON ((t.id = s.tenant_id)))
     JOIN users u ON ((u.id = b.subject_user_id)))
     JOIN tenant_members m ON (((m.tenant_id = s.tenant_id) AND (m.user_id = u.id))))
  WHERE ((b.subject_type = 'user'::text) AND (t.disabled_at IS NULL) AND (u.disabled_at IS NULL) AND (u.guest_since IS NULL))
UNION ALL
 SELECT b.resource_site_id AS site_id,
    u.id AS user_id,
        CASE
            WHEN (b.role_id = 'site-admin'::text) THEN 'admin'::text
            ELSE b.role_id
        END AS role,
    b.created_by AS granted_by,
    b.created_at AS granted_at,
    b.id AS binding_id,
    b.subject_type
   FROM ((((role_bindings b
     JOIN sites s ON (((s.id = b.resource_site_id) AND (s.tenant_id = b.subject_tenant_id))))
     JOIN tenants t ON ((t.id = s.tenant_id)))
     JOIN tenant_members m ON ((m.tenant_id = b.subject_tenant_id)))
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((b.subject_type = 'tenant'::text) AND (t.disabled_at IS NULL) AND (u.disabled_at IS NULL) AND (u.guest_since IS NULL))
UNION ALL
 SELECT b.resource_site_id AS site_id,
    u.id AS user_id,
    b.role_id AS role,
    b.created_by AS granted_by,
    b.created_at AS granted_at,
    b.id AS binding_id,
    b.subject_type
   FROM (((role_bindings b
     JOIN sites s ON ((s.id = b.resource_site_id)))
     JOIN tenants t ON ((t.id = s.tenant_id)))
     JOIN users u ON (((u.disabled_at IS NULL) AND (u.guest_since IS NULL))))
  WHERE ((b.subject_type = 'everyone'::text) AND (t.disabled_at IS NULL) AND (s.taken_down_at IS NULL));
CREATE VIEW authorization_tenant_members AS
 SELECT tenant_id,
    user_id,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM role_bindings b
              WHERE ((b.resource_tenant_id = m.tenant_id) AND (b.subject_user_id = m.user_id) AND (b.role_id = 'tenant-admin'::text)))) THEN 'admin'::text
            ELSE 'member'::text
        END AS role
   FROM tenant_members m;
CREATE TABLE builds (
    id text NOT NULL,
    site_id text NOT NULL,
    source_key text NOT NULL,
    expected_version_id text,
    status text NOT NULL,
    detected_kind text,
    log text DEFAULT ''::text NOT NULL,
    degradations text DEFAULT '[]'::text NOT NULL,
    lease_owner text,
    lease_expires_at bigint,
    attempts integer DEFAULT 0 NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    CONSTRAINT builds_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'superseded'::text, 'cancelled'::text])))
);
CREATE TABLE comment_attachments (
    id text NOT NULL,
    site_id text NOT NULL,
    version_id text NOT NULL,
    share_id text,
    owner_id text NOT NULL,
    message_id text,
    name text NOT NULL,
    mime_type text NOT NULL,
    byte_size bigint NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    created_at bigint NOT NULL,
    ready integer DEFAULT 0 NOT NULL,
    deleted_at bigint
);
CREATE TABLE comment_context_assets (
    id text NOT NULL,
    message_id text NOT NULL,
    kind text NOT NULL,
    storage_key text NOT NULL,
    mime_type text NOT NULL,
    byte_size bigint NOT NULL,
    pixel_width integer NOT NULL,
    pixel_height integer NOT NULL,
    sha256 text NOT NULL,
    created_at bigint NOT NULL,
    deleted_at bigint,
    CONSTRAINT comment_context_assets_byte_size_check CHECK ((byte_size > 0)),
    CONSTRAINT comment_context_assets_kind_check CHECK ((kind = ANY (ARRAY['region_image'::text, 'page_image'::text]))),
    CONSTRAINT comment_context_assets_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text]))),
    CONSTRAINT comment_context_assets_pixel_height_check CHECK ((pixel_height > 0)),
    CONSTRAINT comment_context_assets_pixel_width_check CHECK ((pixel_width > 0))
);
CREATE TABLE comment_mentions (
    message_id text NOT NULL,
    mentioned_user_id text NOT NULL,
    created_at bigint NOT NULL,
    removed_at bigint
);
CREATE TABLE comment_messages (
    id text NOT NULL,
    thread_id text NOT NULL,
    author_user_id text NOT NULL,
    is_root integer NOT NULL,
    body text,
    client_request_id text NOT NULL,
    request_fingerprint text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    created_at bigint NOT NULL,
    edited_at bigint,
    deleted_at bigint,
    deleted_by text,
    rich_content jsonb,
    CONSTRAINT comment_messages_check CHECK ((((deleted_at IS NULL) AND (deleted_by IS NULL) AND (body IS NOT NULL) AND (length(TRIM(BOTH FROM body)) > 0)) OR ((deleted_at IS NOT NULL) AND (deleted_by IS NOT NULL) AND (body IS NULL)))),
    CONSTRAINT comment_messages_is_root_check CHECK ((is_root = ANY (ARRAY[0, 1]))),
    CONSTRAINT comment_messages_revision_check CHECK ((revision > 0))
);
CREATE TABLE comment_reactions (
    message_id text NOT NULL,
    user_id text NOT NULL,
    emoji text NOT NULL,
    created_at bigint NOT NULL,
    CONSTRAINT comment_reactions_emoji_check CHECK (((length(emoji) >= 1) AND (length(emoji) <= 128)))
);
CREATE TABLE comment_read_messages (
    user_id text NOT NULL,
    message_id text NOT NULL
);
CREATE TABLE comment_read_scopes (
    user_id text NOT NULL,
    site_id text NOT NULL,
    scope_key text NOT NULL,
    read_through bigint NOT NULL
);
CREATE TABLE comment_secrets (
    id text NOT NULL,
    secret text NOT NULL
);
CREATE TABLE comment_spaces (
    id text NOT NULL,
    site_id text NOT NULL,
    version_id text NOT NULL,
    kind text NOT NULL,
    share_id text,
    created_at bigint NOT NULL,
    CONSTRAINT comment_spaces_check CHECK ((((kind = 'main'::text) AND (share_id IS NULL)) OR ((kind = 'share'::text) AND (share_id IS NOT NULL)))),
    CONSTRAINT comment_spaces_kind_check CHECK ((kind = ANY (ARRAY['main'::text, 'share'::text])))
);
CREATE TABLE comment_subscriptions (
    thread_id text NOT NULL,
    user_id text NOT NULL,
    state text NOT NULL,
    source text NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    CONSTRAINT comment_subscriptions_source_check CHECK ((source = ANY (ARRAY['create'::text, 'reply'::text, 'manual'::text]))),
    CONSTRAINT comment_subscriptions_state_check CHECK ((state = ANY (ARRAY['following'::text, 'unfollowed'::text])))
);
CREATE TABLE comment_threads (
    id text NOT NULL,
    space_id text NOT NULL,
    created_by text NOT NULL,
    anchor jsonb NOT NULL,
    context_snapshot jsonb NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolved_by text,
    resolved_at bigint,
    revision integer DEFAULT 1 NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    result_version_id text,
    result_associated_by text,
    result_associated_at bigint,
    result_actor_kind text,
    CONSTRAINT comment_threads_check CHECK ((((status = 'open'::text) AND (resolved_by IS NULL) AND (resolved_at IS NULL)) OR ((status = 'resolved'::text) AND (resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL)))),
    CONSTRAINT comment_threads_revision_check CHECK ((revision > 0)),
    CONSTRAINT comment_threads_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text])))
);
CREATE TABLE connector_google_oauth (
    site_id text NOT NULL,
    name text NOT NULL,
    state_hash text NOT NULL,
    session_id text NOT NULL,
    declaration_hash text NOT NULL,
    verifier text NOT NULL,
    expires_at bigint NOT NULL,
    claimed integer DEFAULT 0 NOT NULL
);
CREATE TABLE connector_model_usage (
    site_id text NOT NULL,
    name text NOT NULL,
    day text NOT NULL,
    calls integer NOT NULL,
    tokens integer NOT NULL
);
CREATE TABLE device_grants (
    device_code text NOT NULL,
    user_code text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    user_id text,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    consumed_at bigint,
    CONSTRAINT device_grants_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'consumed'::text])))
);
CREATE TABLE folder_assignments (
    user_id text NOT NULL,
    site_id text NOT NULL,
    folder_id text NOT NULL,
    updated_at bigint NOT NULL
);
CREATE TABLE folders (
    id text NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    sort integer NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL
);
CREATE TABLE main_link_passcodes (
    site_id text NOT NULL,
    id text NOT NULL,
    ciphertext text NOT NULL,
    passcode_hash text NOT NULL
);
CREATE TABLE main_passcode_secret (
    id text NOT NULL,
    secret text NOT NULL
);
CREATE TABLE notification_events (
    id text CONSTRAINT notification_events_next_id_not_null NOT NULL,
    type text CONSTRAINT notification_events_next_type_not_null NOT NULL,
    message_id text CONSTRAINT notification_events_next_message_id_not_null NOT NULL,
    actor_user_id text CONSTRAINT notification_events_next_actor_user_id_not_null NOT NULL,
    actor_kind text CONSTRAINT notification_events_next_actor_kind_not_null NOT NULL,
    created_at bigint CONSTRAINT notification_events_next_created_at_not_null NOT NULL,
    CONSTRAINT notification_events_next_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['user'::text, 'agent'::text]))),
    CONSTRAINT notification_events_next_type_check CHECK ((type = ANY (ARRAY['comment.reply_created'::text, 'comment.mentioned'::text])))
);
CREATE TABLE oauth_assertion_jtis (
    id text NOT NULL,
    expires_at bigint NOT NULL
);
CREATE TABLE oauth_authorizations (
    id text NOT NULL,
    client_id text NOT NULL,
    client_name text NOT NULL,
    redirect_uri text NOT NULL,
    scope text NOT NULL,
    state text,
    code_challenge text NOT NULL,
    resource text NOT NULL,
    user_id text NOT NULL,
    code_hash text,
    grant_id text,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    approved_at bigint,
    consumed_at bigint
);
CREATE TABLE oauth_clients (
    id text NOT NULL,
    secret_hash text,
    name text NOT NULL,
    redirect_uris text NOT NULL,
    token_endpoint_auth_method text NOT NULL,
    created_at bigint NOT NULL,
    last_used_at bigint
);
CREATE TABLE oauth_tokens (
    id text NOT NULL,
    kind text NOT NULL,
    grant_id text NOT NULL,
    user_id text NOT NULL,
    client_id text NOT NULL,
    client_name text NOT NULL,
    scope text NOT NULL,
    resource text NOT NULL,
    grant_created_at bigint NOT NULL,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    absolute_expires_at bigint NOT NULL,
    last_used_at bigint,
    revoked_at bigint,
    CONSTRAINT oauth_tokens_kind_check CHECK ((kind = ANY (ARRAY['access'::text, 'refresh'::text])))
);
CREATE TABLE oidc_flows (
    flow_id text NOT NULL,
    verifier text NOT NULL,
    nonce text NOT NULL,
    return_to text NOT NULL,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    consumed_at bigint
);
CREATE TABLE package_jobs (
    version_id text NOT NULL,
    owner_key text NOT NULL,
    payload text NOT NULL,
    title text,
    target_slug text,
    state text NOT NULL,
    stage text NOT NULL,
    processed integer DEFAULT 0 NOT NULL,
    total integer,
    attempts integer DEFAULT 0 NOT NULL,
    retryable integer DEFAULT 0 NOT NULL,
    error text,
    result text,
    lease text,
    lease_until bigint DEFAULT 0 NOT NULL,
    available_at bigint NOT NULL,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL
);
CREATE TABLE permissions (
    code text NOT NULL,
    resource_type text NOT NULL,
    description text NOT NULL,
    CONSTRAINT permissions_resource_type_check CHECK ((resource_type = ANY (ARRAY['platform'::text, 'tenant'::text, 'site'::text])))
);
CREATE TABLE preview_secret (
    id text NOT NULL,
    secret text NOT NULL,
    revision text NOT NULL,
    updated_at bigint NOT NULL,
    CONSTRAINT preview_secret_id_check CHECK ((id = 'active'::text))
);
CREATE TABLE publish_operations (
    id text NOT NULL,
    owner_key text NOT NULL,
    fingerprint text NOT NULL,
    state text NOT NULL,
    lease text NOT NULL,
    lease_until bigint NOT NULL,
    expires_at bigint NOT NULL,
    result text,
    http_status integer,
    client_fingerprint text
);
CREATE TABLE publish_tokens (
    id text NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    created_at bigint NOT NULL,
    last_used_at bigint,
    revoked_at bigint
);
CREATE TABLE rbac_audit (
    id text NOT NULL,
    tenant_id text NOT NULL,
    actor_id text,
    action text NOT NULL,
    target_id text NOT NULL,
    reason text NOT NULL,
    created_at bigint NOT NULL
);
CREATE TABLE reactions (
    id text NOT NULL,
    site_id text NOT NULL,
    message_id text,
    kind text NOT NULL,
    user_id text,
    anonymous_actor_hash text,
    created_at bigint NOT NULL,
    CONSTRAINT reactions_check CHECK ((((user_id IS NOT NULL) AND (anonymous_actor_hash IS NULL)) OR ((user_id IS NULL) AND (anonymous_actor_hash IS NOT NULL) AND (message_id IS NULL)))),
    CONSTRAINT reactions_kind_check CHECK ((kind = 'like'::text))
);
CREATE TABLE role_permissions (
    role_id text NOT NULL,
    permission_code text NOT NULL
);
CREATE TABLE roles (
    id text NOT NULL,
    code text NOT NULL,
    resource_type text NOT NULL,
    tenant_id text,
    is_builtin boolean NOT NULL,
    description text NOT NULL,
    created_at bigint NOT NULL,
    CONSTRAINT roles_check CHECK ((((is_builtin = true) AND (tenant_id IS NULL)) OR ((is_builtin = false) AND (tenant_id IS NOT NULL)))),
    CONSTRAINT roles_resource_type_check CHECK ((resource_type = ANY (ARRAY['platform'::text, 'tenant'::text, 'site'::text])))
);
CREATE TABLE s3_content (
    site_id text NOT NULL,
    digest text NOT NULL,
    size_bytes bigint NOT NULL,
    pack_id text,
    object_id text,
    cleanup_after bigint,
    attempted_at bigint
);
CREATE TABLE s3_indexed_versions (
    site_id text NOT NULL,
    version_id text NOT NULL,
    cleanup_after bigint,
    retry_after bigint
);
CREATE TABLE s3_pack_leases (
    site_id text NOT NULL,
    path text NOT NULL,
    lease text NOT NULL,
    lease_until bigint NOT NULL
);
CREATE TABLE s3_packs (
    site_id text NOT NULL,
    pack_id text NOT NULL,
    created_at bigint NOT NULL
);
CREATE TABLE s3_version_files (
    site_id text NOT NULL,
    version_id text NOT NULL,
    path text NOT NULL,
    digest text NOT NULL,
    written_at bigint NOT NULL
);
CREATE TABLE sessions (
    id text NOT NULL,
    user_id text NOT NULL,
    oidc_sid text,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    absolute_expires_at bigint NOT NULL,
    last_seen_at bigint,
    revoked_at bigint,
    ip text,
    user_agent text
);
CREATE TABLE settings (
    scope text NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    updated_at bigint NOT NULL,
    updated_by text
);
CREATE TABLE share_access_receipts (
    user_id text NOT NULL,
    space_id text NOT NULL,
    tenant_id text NOT NULL,
    access_revision bigint NOT NULL,
    verified_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    revoked_at bigint
);
CREATE TABLE share_grants (
    share_id text NOT NULL,
    user_id text,
    email text,
    granted_by text,
    granted_at bigint NOT NULL,
    CONSTRAINT share_grants_check CHECK (((user_id IS NULL) <> (email IS NULL)))
);
CREATE TABLE share_views (
    share_id text NOT NULL,
    site_id text NOT NULL,
    user_id text,
    anon_id text,
    ip text,
    user_agent text,
    viewed_at bigint NOT NULL
);
CREATE TABLE sharing_defaults (
    tenant_id text NOT NULL,
    user_id text DEFAULT ''::text NOT NULL,
    audience text NOT NULL,
    comments integer NOT NULL,
    updated_at bigint NOT NULL,
    CONSTRAINT sharing_defaults_audience_check CHECK ((audience = ANY (ARRAY['private'::text, 'tenant'::text, 'login'::text, 'anyone'::text, 'public'::text]))),
    CONSTRAINT sharing_defaults_comments_check CHECK ((comments = ANY (ARRAY[0, 1])))
);
CREATE TABLE sharing_scopes (
    id text NOT NULL,
    owner_id text NOT NULL,
    folder_id text,
    token text NOT NULL,
    enabled integer DEFAULT 1 NOT NULL,
    audience text NOT NULL,
    comments integer NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    updated_at bigint NOT NULL,
    CONSTRAINT sharing_scopes_audience_check CHECK ((audience = ANY (ARRAY['private'::text, 'tenant'::text, 'login'::text, 'anyone'::text, 'public'::text]))),
    CONSTRAINT sharing_scopes_comments_check CHECK ((comments = ANY (ARRAY[0, 1]))),
    CONSTRAINT sharing_scopes_enabled_check CHECK ((enabled = ANY (ARRAY[0, 1])))
);
CREATE TABLE site_comment_settings (
    site_id text NOT NULL,
    main_policy text DEFAULT 'login'::text NOT NULL,
    updated_by text,
    updated_at bigint NOT NULL,
    reader_access integer DEFAULT 0 NOT NULL,
    CONSTRAINT site_comment_settings_main_policy_check CHECK ((main_policy = ANY (ARRAY['off'::text, 'login'::text, 'members'::text]))),
    CONSTRAINT site_comment_settings_reader_access_check CHECK ((reader_access = ANY (ARRAY[0, 1])))
);
CREATE TABLE site_connectors (
    site_id text NOT NULL,
    name text NOT NULL,
    host text NOT NULL,
    sealed bytea,
    wrapped_key bytea,
    key_version text,
    hint text,
    added_by text,
    added_at timestamp with time zone,
    approved_hash text,
    state text NOT NULL,
    stopped_reason text,
    next_run_at timestamp with time zone,
    last_run_at timestamp with time zone,
    last_result text,
    failures integer DEFAULT 0 NOT NULL,
    lease text,
    lease_until timestamp with time zone,
    manual_run_at bigint,
    last_trigger text,
    CONSTRAINT site_connectors_state_check CHECK ((state = ANY (ARRAY['needs_key'::text, 'live'::text, 'needs_approval'::text, 'stopped'::text])))
);
CREATE TABLE site_data (
    site_id text NOT NULL,
    generation bigint NOT NULL,
    object_key text NOT NULL,
    sha256 text NOT NULL,
    byte_size bigint NOT NULL,
    doc_count integer NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    updated_by text,
    CONSTRAINT site_data_byte_size_check CHECK ((byte_size >= 0)),
    CONSTRAINT site_data_doc_count_check CHECK ((doc_count >= 0)),
    CONSTRAINT site_data_generation_check CHECK ((generation > 0))
);
CREATE TABLE site_details (
    site_id text NOT NULL,
    description text NOT NULL,
    updated_by text,
    updated_at bigint NOT NULL
);
CREATE TABLE site_files (
    site_id text NOT NULL,
    kind text NOT NULL,
    path text NOT NULL,
    hash text NOT NULL,
    digest text NOT NULL,
    bytes bigint NOT NULL,
    chars integer NOT NULL,
    gate text NOT NULL,
    CONSTRAINT site_files_gate_check CHECK ((gate = ANY (ARRAY['text'::text, 'source'::text])))
);
CREATE TABLE site_index (
    site_id text NOT NULL,
    version_id text NOT NULL,
    data_generation bigint,
    extractor_version integer NOT NULL,
    indexed_at bigint NOT NULL,
    text_limit bigint NOT NULL,
    artifact_limit bigint NOT NULL
);
CREATE TABLE site_previews (
    site_id text NOT NULL,
    source text NOT NULL,
    body text NOT NULL,
    revision integer NOT NULL,
    updated_by text,
    updated_at bigint NOT NULL,
    CONSTRAINT site_previews_source_check CHECK ((source = ANY (ARRAY['default'::text, 'card'::text, 'auto'::text, 'html'::text, 'png'::text, 'page'::text])))
);
CREATE TABLE site_shares (
    id text NOT NULL,
    site_id text NOT NULL,
    token_hash text NOT NULL,
    policy text NOT NULL,
    passcode_hash text,
    label text,
    created_by text,
    created_anon text,
    created_at bigint NOT NULL,
    expires_at bigint,
    revoked_at bigint,
    mode text DEFAULT 'view'::text NOT NULL,
    version_id text,
    token text,
    source text,
    revision bigint DEFAULT 0 NOT NULL,
    access_revision bigint DEFAULT 0 NOT NULL,
    CONSTRAINT site_shares_mode_check CHECK ((mode = ANY (ARRAY['view'::text, 'comment'::text, 'edit'::text]))),
    CONSTRAINT site_shares_policy_check CHECK ((policy = ANY (ARRAY['public'::text, 'login'::text, 'people'::text, 'passcode'::text])))
);
CREATE TABLE site_sharing_state (
    site_id text NOT NULL,
    owner_id text,
    audience text NOT NULL,
    comments integer NOT NULL,
    source text NOT NULL,
    source_id text,
    revision integer DEFAULT 1 NOT NULL,
    pending integer DEFAULT 0 NOT NULL,
    updated_at bigint NOT NULL,
    CONSTRAINT site_sharing_state_audience_check CHECK ((audience = ANY (ARRAY['private'::text, 'tenant'::text, 'login'::text, 'anyone'::text, 'public'::text, 'passcode'::text]))),
    CONSTRAINT site_sharing_state_comments_check CHECK ((comments = ANY (ARRAY[0, 1]))),
    CONSTRAINT site_sharing_state_pending_check CHECK ((pending = ANY (ARRAY[0, 1]))),
    CONSTRAINT site_sharing_state_source_check CHECK ((source = ANY (ARRAY['default'::text, 'manual'::text, 'folder'::text, 'all'::text])))
);
CREATE TABLE site_tags (
    site_id text NOT NULL,
    tag text NOT NULL,
    added_by text,
    added_at bigint NOT NULL
);
CREATE TABLE site_texts (
    site_id text NOT NULL,
    version_id text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    chars integer NOT NULL,
    tokens tsvector NOT NULL,
    extracted_at bigint NOT NULL,
    extractor_version integer DEFAULT 0 NOT NULL
);
CREATE TABLE site_thumbnails (
    site_id text NOT NULL,
    version_id text NOT NULL,
    status text NOT NULL,
    content_type text,
    failed_version_id text,
    attempts integer DEFAULT 0 NOT NULL,
    error text,
    updated_at bigint NOT NULL,
    preview_revision integer DEFAULT 0 NOT NULL,
    data_digest text,
    data_snapshot text,
    failed_data_snapshot text,
    CONSTRAINT site_thumbnails_status_check CHECK ((status = ANY (ARRAY['ready'::text, 'failed'::text])))
);
CREATE TABLE site_views (
    site_id text NOT NULL,
    user_id text,
    anon_id text,
    ip text,
    user_agent text,
    viewed_at bigint NOT NULL
);
CREATE TABLE tag_groups (
    name text NOT NULL,
    label text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at bigint NOT NULL
);
CREATE TABLE texts (
    hash text NOT NULL,
    extractor_version integer NOT NULL,
    chars integer NOT NULL,
    truncated integer NOT NULL,
    body text NOT NULL,
    tokens tsvector DEFAULT ''::tsvector NOT NULL,
    CONSTRAINT texts_truncated_check CHECK ((truncated = ANY (ARRAY[0, 1])))
);
CREATE TABLE upload_handoffs (
    id text NOT NULL,
    version_id text NOT NULL,
    owner_key text NOT NULL,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    created_ip text,
    used_at bigint,
    used_ip text,
    used_user_agent text,
    outcome text,
    bytes bigint,
    sha256 text
);
CREATE TABLE upload_sessions (
    version_id text NOT NULL,
    site_id text NOT NULL,
    target_slug text,
    title text,
    owner_key text NOT NULL,
    files text DEFAULT '[]'::text NOT NULL,
    created_at bigint NOT NULL,
    tenant_id text,
    package_options text,
    package_lease text,
    package_lease_until bigint
);
CREATE TABLE user_notifications (
    id text CONSTRAINT user_notifications_next_id_not_null NOT NULL,
    event_id text CONSTRAINT user_notifications_next_event_id_not_null NOT NULL,
    recipient_user_id text CONSTRAINT user_notifications_next_recipient_user_id_not_null NOT NULL,
    reason text DEFAULT 'following'::text CONSTRAINT user_notifications_next_reason_not_null NOT NULL,
    read_at bigint,
    created_at bigint CONSTRAINT user_notifications_next_created_at_not_null NOT NULL
);
CREATE TABLE user_site_pins (
    user_id text NOT NULL,
    site_id text NOT NULL,
    pinned_at bigint NOT NULL
);
CREATE TABLE versions (
    seq bigint NOT NULL,
    id text NOT NULL,
    site_id text NOT NULL,
    entry text NOT NULL,
    file_count bigint NOT NULL,
    byte_size bigint NOT NULL,
    source text NOT NULL,
    created_at bigint NOT NULL,
    created_by text,
    package_meta text,
    capabilities text DEFAULT '{}'::text NOT NULL
);
CREATE SEQUENCE versions_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE versions_seq_seq OWNED BY versions.seq;
ALTER TABLE ONLY audit_log ALTER COLUMN seq SET DEFAULT nextval('audit_log_seq_seq'::regclass);
ALTER TABLE ONLY versions ALTER COLUMN seq SET DEFAULT nextval('versions_seq_seq'::regclass);
ALTER TABLE ONLY admin_log
    ADD CONSTRAINT admin_log_pkey PRIMARY KEY (id);
ALTER TABLE ONLY archived_view_counts
    ADD CONSTRAINT archived_view_counts_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY artifact_data_identity_secret
    ADD CONSTRAINT artifact_data_identity_secret_pkey PRIMARY KEY (id);
ALTER TABLE ONLY audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);
ALTER TABLE ONLY builds
    ADD CONSTRAINT builds_pkey PRIMARY KEY (id);
ALTER TABLE ONLY comment_attachments
    ADD CONSTRAINT comment_attachments_pkey PRIMARY KEY (id);
ALTER TABLE ONLY comment_context_assets
    ADD CONSTRAINT comment_context_assets_pkey PRIMARY KEY (id);
ALTER TABLE ONLY comment_context_assets
    ADD CONSTRAINT comment_context_assets_storage_key_key UNIQUE (storage_key);
ALTER TABLE ONLY comment_mentions
    ADD CONSTRAINT comment_mentions_pkey PRIMARY KEY (message_id, mentioned_user_id);
ALTER TABLE ONLY comment_messages
    ADD CONSTRAINT comment_messages_author_user_id_client_request_id_key UNIQUE (author_user_id, client_request_id);
ALTER TABLE ONLY comment_messages
    ADD CONSTRAINT comment_messages_pkey PRIMARY KEY (id);
ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_pkey PRIMARY KEY (message_id, user_id, emoji);
ALTER TABLE ONLY comment_read_messages
    ADD CONSTRAINT comment_read_messages_pkey PRIMARY KEY (user_id, message_id);
ALTER TABLE ONLY comment_read_scopes
    ADD CONSTRAINT comment_read_scopes_pkey PRIMARY KEY (user_id, site_id, scope_key);
ALTER TABLE ONLY comment_secrets
    ADD CONSTRAINT comment_secrets_pkey PRIMARY KEY (id);
ALTER TABLE ONLY comment_spaces
    ADD CONSTRAINT comment_spaces_pkey PRIMARY KEY (id);
ALTER TABLE ONLY comment_subscriptions
    ADD CONSTRAINT comment_subscriptions_pkey PRIMARY KEY (thread_id, user_id);
ALTER TABLE ONLY comment_threads
    ADD CONSTRAINT comment_threads_pkey PRIMARY KEY (id);
ALTER TABLE ONLY connector_google_oauth
    ADD CONSTRAINT connector_google_oauth_pkey PRIMARY KEY (site_id, name);
ALTER TABLE ONLY connector_google_oauth
    ADD CONSTRAINT connector_google_oauth_state_hash_key UNIQUE (state_hash);
ALTER TABLE ONLY connector_model_usage
    ADD CONSTRAINT connector_model_usage_pkey PRIMARY KEY (site_id, name);
ALTER TABLE ONLY device_grants
    ADD CONSTRAINT device_grants_pkey PRIMARY KEY (device_code);
ALTER TABLE ONLY device_grants
    ADD CONSTRAINT device_grants_user_code_key UNIQUE (user_code);
ALTER TABLE ONLY folder_assignments
    ADD CONSTRAINT folder_assignments_pkey PRIMARY KEY (user_id, site_id);
ALTER TABLE ONLY folders
    ADD CONSTRAINT folders_pkey PRIMARY KEY (id);
ALTER TABLE ONLY main_link_passcodes
    ADD CONSTRAINT main_link_passcodes_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY main_passcode_secret
    ADD CONSTRAINT main_passcode_secret_pkey PRIMARY KEY (id);
ALTER TABLE ONLY notification_events
    ADD CONSTRAINT notification_events_next_pkey PRIMARY KEY (id);
ALTER TABLE ONLY notification_events
    ADD CONSTRAINT notification_events_next_type_message_id_key UNIQUE (type, message_id);
ALTER TABLE ONLY oauth_assertion_jtis
    ADD CONSTRAINT oauth_assertion_jtis_pkey PRIMARY KEY (id);
ALTER TABLE ONLY oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_pkey PRIMARY KEY (id);
ALTER TABLE ONLY oauth_clients
    ADD CONSTRAINT oauth_clients_pkey PRIMARY KEY (id);
ALTER TABLE ONLY oauth_tokens
    ADD CONSTRAINT oauth_tokens_pkey PRIMARY KEY (id);
ALTER TABLE ONLY oidc_flows
    ADD CONSTRAINT oidc_flows_pkey PRIMARY KEY (flow_id);
ALTER TABLE ONLY package_jobs
    ADD CONSTRAINT package_jobs_pkey PRIMARY KEY (version_id);
ALTER TABLE ONLY permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (code);
ALTER TABLE ONLY preview_secret
    ADD CONSTRAINT preview_secret_pkey PRIMARY KEY (id);
ALTER TABLE ONLY publish_operations
    ADD CONSTRAINT publish_operations_pkey PRIMARY KEY (id);
ALTER TABLE ONLY publish_tokens
    ADD CONSTRAINT publish_tokens_pkey PRIMARY KEY (id);
ALTER TABLE ONLY rbac_audit
    ADD CONSTRAINT rbac_audit_pkey PRIMARY KEY (id);
ALTER TABLE ONLY reactions
    ADD CONSTRAINT reactions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY role_bindings
    ADD CONSTRAINT role_bindings_pkey PRIMARY KEY (id);
ALTER TABLE ONLY role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role_id, permission_code);
ALTER TABLE ONLY roles
    ADD CONSTRAINT roles_id_resource_type_key UNIQUE (id, resource_type);
ALTER TABLE ONLY roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);
ALTER TABLE ONLY s3_content
    ADD CONSTRAINT s3_content_pkey PRIMARY KEY (site_id, digest);
ALTER TABLE ONLY s3_indexed_versions
    ADD CONSTRAINT s3_indexed_versions_pkey PRIMARY KEY (version_id);
ALTER TABLE ONLY s3_pack_leases
    ADD CONSTRAINT s3_pack_leases_pkey PRIMARY KEY (site_id, path);
ALTER TABLE ONLY s3_packs
    ADD CONSTRAINT s3_packs_pkey PRIMARY KEY (site_id, pack_id);
ALTER TABLE ONLY s3_version_files
    ADD CONSTRAINT s3_version_files_pkey PRIMARY KEY (site_id, version_id, path);
ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (scope, key);
ALTER TABLE ONLY share_access_receipts
    ADD CONSTRAINT share_access_receipts_pkey PRIMARY KEY (user_id, space_id);
ALTER TABLE ONLY sharing_defaults
    ADD CONSTRAINT sharing_defaults_pkey PRIMARY KEY (tenant_id, user_id);
ALTER TABLE ONLY sharing_scopes
    ADD CONSTRAINT sharing_scopes_pkey PRIMARY KEY (id);
ALTER TABLE ONLY sharing_scopes
    ADD CONSTRAINT sharing_scopes_token_key UNIQUE (token);
ALTER TABLE ONLY site_comment_settings
    ADD CONSTRAINT site_comment_settings_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_connectors
    ADD CONSTRAINT site_connectors_pkey PRIMARY KEY (site_id, name);
ALTER TABLE ONLY site_data
    ADD CONSTRAINT site_data_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_details
    ADD CONSTRAINT site_details_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_files
    ADD CONSTRAINT site_files_pkey PRIMARY KEY (site_id, kind, path);
ALTER TABLE ONLY site_index
    ADD CONSTRAINT site_index_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_previews
    ADD CONSTRAINT site_previews_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_shares
    ADD CONSTRAINT site_shares_pkey PRIMARY KEY (id);
ALTER TABLE ONLY site_shares
    ADD CONSTRAINT site_shares_token_hash_key UNIQUE (token_hash);
ALTER TABLE ONLY site_sharing_state
    ADD CONSTRAINT site_sharing_state_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_tags
    ADD CONSTRAINT site_tags_pkey PRIMARY KEY (site_id, tag);
ALTER TABLE ONLY site_texts
    ADD CONSTRAINT site_texts_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY site_thumbnails
    ADD CONSTRAINT site_thumbnails_pkey PRIMARY KEY (site_id);
ALTER TABLE ONLY sites
    ADD CONSTRAINT sites_pkey PRIMARY KEY (id);
ALTER TABLE ONLY sites
    ADD CONSTRAINT sites_slug_key UNIQUE (slug);
ALTER TABLE ONLY tag_groups
    ADD CONSTRAINT tag_groups_pkey PRIMARY KEY (name);
ALTER TABLE ONLY tenant_members
    ADD CONSTRAINT tenant_members_pkey PRIMARY KEY (tenant_id, user_id);
ALTER TABLE ONLY tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);
ALTER TABLE ONLY texts
    ADD CONSTRAINT texts_pkey PRIMARY KEY (hash);
ALTER TABLE ONLY upload_handoffs
    ADD CONSTRAINT upload_handoffs_pkey PRIMARY KEY (id);
ALTER TABLE ONLY upload_sessions
    ADD CONSTRAINT upload_sessions_pkey PRIMARY KEY (version_id);
ALTER TABLE ONLY user_notifications
    ADD CONSTRAINT user_notifications_next_event_id_recipient_user_id_key UNIQUE (event_id, recipient_user_id);
ALTER TABLE ONLY user_notifications
    ADD CONSTRAINT user_notifications_next_pkey PRIMARY KEY (id);
ALTER TABLE ONLY user_site_pins
    ADD CONSTRAINT user_site_pins_pkey PRIMARY KEY (user_id, site_id);
ALTER TABLE ONLY users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY versions
    ADD CONSTRAINT versions_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX binding_identity ON role_bindings USING btree (resource_type, COALESCE(resource_tenant_id, resource_site_id), subject_type, COALESCE(subject_user_id, subject_tenant_id, ''::text));
CREATE INDEX binding_organization ON role_bindings USING btree (resource_tenant_id);
CREATE INDEX binding_site ON role_bindings USING btree (resource_site_id);
CREATE INDEX binding_tenant ON role_bindings USING btree (subject_tenant_id, resource_site_id);
CREATE INDEX binding_user ON role_bindings USING btree (subject_user_id, resource_site_id);
CREATE INDEX comment_mentions_recipient ON comment_mentions USING btree (mentioned_user_id, message_id) WHERE (removed_at IS NULL);
CREATE INDEX comment_messages_participant ON comment_messages USING btree (author_user_id, thread_id);
CREATE INDEX comment_threads_author ON comment_threads USING btree (created_by, space_id, created_at, id);
CREATE INDEX comment_threads_creation ON comment_threads USING btree (space_id, created_at, id);
CREATE INDEX connector_google_oauth_expiry_idx ON connector_google_oauth USING btree (expires_at);
CREATE INDEX idx_admin_log_created ON admin_log USING btree (created_at DESC);
CREATE INDEX idx_admin_log_retention ON admin_log USING btree (created_at, id);
CREATE INDEX idx_admin_log_target ON admin_log USING btree (target_id, created_at DESC);
CREATE INDEX idx_audit_actor ON audit_log USING btree (actor_user_id, created_at DESC);
CREATE INDEX idx_audit_log_retention ON audit_log USING btree (created_at, id);
CREATE INDEX idx_audit_site ON audit_log USING btree (site_id, created_at DESC);
CREATE INDEX idx_builds_claimable ON builds USING btree (status, lease_expires_at, created_at);
CREATE INDEX idx_builds_site ON builds USING btree (site_id, created_at DESC);
CREATE INDEX idx_comment_activity ON comment_threads USING btree (space_id, updated_at DESC, id DESC);
CREATE INDEX idx_comment_assets_message ON comment_context_assets USING btree (message_id);
CREATE INDEX idx_comment_attachments_cleanup ON comment_attachments USING btree (deleted_at, created_at);
CREATE INDEX idx_comment_attachments_message ON comment_attachments USING btree (message_id);
CREATE UNIQUE INDEX idx_comment_main_space ON comment_spaces USING btree (site_id, version_id) WHERE (kind = 'main'::text);
CREATE INDEX idx_comment_messages ON comment_messages USING btree (thread_id, created_at, id);
CREATE INDEX idx_comment_receipt_message ON comment_read_messages USING btree (message_id, user_id);
CREATE UNIQUE INDEX idx_comment_root ON comment_messages USING btree (thread_id) WHERE (is_root = 1);
CREATE UNIQUE INDEX idx_comment_share_space ON comment_spaces USING btree (share_id, version_id) WHERE (kind = 'share'::text);
CREATE INDEX idx_comment_status ON comment_threads USING btree (space_id, status, updated_at DESC, id DESC);
CREATE INDEX idx_comment_unread_time ON comment_messages USING btree (created_at, id);
CREATE INDEX idx_folder_assignments_folder ON folder_assignments USING btree (folder_id);
CREATE INDEX idx_folders_user ON folders USING btree (user_id, sort, created_at);
CREATE UNIQUE INDEX idx_message_like_user ON reactions USING btree (message_id, user_id) WHERE (message_id IS NOT NULL);
CREATE INDEX idx_oauth_assertion_jtis_expiry ON oauth_assertion_jtis USING btree (expires_at);
CREATE INDEX idx_oauth_authorizations_expiry ON oauth_authorizations USING btree (expires_at);
CREATE INDEX idx_oauth_tokens_expiry ON oauth_tokens USING btree (expires_at);
CREATE INDEX idx_oauth_tokens_grant ON oauth_tokens USING btree (grant_id);
CREATE INDEX idx_oauth_tokens_user ON oauth_tokens USING btree (user_id, created_at DESC);
CREATE INDEX idx_oidc_flows_expiry ON oidc_flows USING btree (expires_at);
CREATE INDEX idx_publish_operations_expiry ON publish_operations USING btree (expires_at);
CREATE INDEX idx_publish_tokens_user ON publish_tokens USING btree (user_id, created_at DESC);
CREATE INDEX idx_rbac_audit_retention ON rbac_audit USING btree (created_at, id);
CREATE INDEX idx_s3_file_content ON s3_version_files USING btree (site_id, digest);
CREATE INDEX idx_s3_pack_queue ON s3_content USING btree (attempted_at) WHERE (pack_id IS NULL);
CREATE INDEX idx_sessions_expiry ON sessions USING btree (expires_at) WHERE (revoked_at IS NULL);
CREATE INDEX idx_sessions_sid ON sessions USING btree (oidc_sid) WHERE (oidc_sid IS NOT NULL);
CREATE INDEX idx_sessions_user ON sessions USING btree (user_id, created_at DESC);
CREATE INDEX idx_share_views_link ON share_views USING btree (share_id, viewed_at DESC);
CREATE INDEX idx_share_views_prune ON share_views USING btree (viewed_at);
CREATE INDEX idx_share_views_reader ON share_views USING btree (site_id, COALESCE(('u:'::text || user_id), ('a:'::text || anon_id), ('i:'::text || ip)), viewed_at DESC);
CREATE INDEX idx_share_views_site ON share_views USING btree (site_id, viewed_at DESC);
CREATE INDEX idx_shares_anon_creator ON site_shares USING btree (created_anon);
CREATE INDEX idx_shares_creator ON site_shares USING btree (created_by);
CREATE INDEX idx_shares_site ON site_shares USING btree (site_id, created_at DESC);
CREATE UNIQUE INDEX idx_shares_site_identity ON site_shares USING btree (site_id, id);
CREATE INDEX idx_site_files_hash ON site_files USING btree (hash);
CREATE UNIQUE INDEX idx_site_like_anon ON reactions USING btree (site_id, anonymous_actor_hash) WHERE ((message_id IS NULL) AND (anonymous_actor_hash IS NOT NULL));
CREATE UNIQUE INDEX idx_site_like_user ON reactions USING btree (site_id, user_id) WHERE ((message_id IS NULL) AND (user_id IS NOT NULL));
CREATE INDEX idx_site_tags_tag ON site_tags USING btree (tag);
CREATE INDEX idx_site_texts_tokens ON site_texts USING gin (tokens);
CREATE INDEX idx_site_views_prune ON site_views USING btree (viewed_at);
CREATE INDEX idx_site_views_reader ON site_views USING btree (site_id, COALESCE(('u:'::text || user_id), ('a:'::text || anon_id), ('i:'::text || ip)), viewed_at DESC);
CREATE INDEX idx_site_views_site ON site_views USING btree (site_id, viewed_at DESC);
CREATE INDEX idx_sites_anon_owner ON sites USING btree (anon_owner_id) WHERE ((anon_owner_id IS NOT NULL) AND (deleted_at IS NULL));
CREATE INDEX idx_sites_data_retention ON sites USING btree (id) WHERE (has_data_upload AND (deleted_at IS NULL));
CREATE INDEX idx_sites_deleted_unpurged ON sites USING btree (deleted_at) WHERE ((deleted_at IS NOT NULL) AND (purged_at IS NULL));
CREATE INDEX idx_sites_owner ON sites USING btree (owner_id, updated_at DESC) WHERE (deleted_at IS NULL);
CREATE INDEX idx_sites_tenant ON sites USING btree (tenant_id, updated_at);
CREATE INDEX idx_sites_updated ON sites USING btree (deleted_at, updated_at DESC);
CREATE INDEX idx_tenant_members_user ON tenant_members USING btree (user_id, tenant_id);
CREATE INDEX idx_texts_tokens ON texts USING gin (tokens);
CREATE INDEX idx_upload_handoffs_created ON upload_handoffs USING btree (created_at);
CREATE INDEX idx_upload_handoffs_version ON upload_handoffs USING btree (version_id);
CREATE INDEX idx_user_site_pins_user_time ON user_site_pins USING btree (user_id, pinned_at DESC);
CREATE INDEX idx_users_email ON users USING btree (lower(email));
CREATE INDEX idx_users_guest ON users USING btree (guest_since);
CREATE INDEX idx_versions_site ON versions USING btree (site_id, seq DESC);
CREATE UNIQUE INDEX idx_versions_site_identity ON versions USING btree (site_id, id);
CREATE INDEX notification_inbox ON user_notifications USING btree (recipient_user_id, created_at DESC, id DESC);
CREATE INDEX notification_unread ON user_notifications USING btree (recipient_user_id, created_at DESC) WHERE (read_at IS NULL);
CREATE INDEX package_jobs_owner ON package_jobs USING btree (owner_key, created_at);
CREATE INDEX package_jobs_pending ON package_jobs USING btree (state, available_at, lease_until);
CREATE UNIQUE INDEX roles_builtin_code ON roles USING btree (code) WHERE (tenant_id IS NULL);
CREATE UNIQUE INDEX roles_tenant_code ON roles USING btree (tenant_id, code) WHERE (tenant_id IS NOT NULL);
CREATE INDEX share_receipts_expiry ON share_access_receipts USING btree (expires_at);
CREATE UNIQUE INDEX sharing_scope_owner ON sharing_scopes USING btree (owner_id, COALESCE(folder_id, ''::text));
CREATE INDEX sharing_state_source ON site_sharing_state USING btree (source_id);
CREATE UNIQUE INDEX tenants_slug_unique ON tenants USING btree (lower(COALESCE(slug, id)));
CREATE UNIQUE INDEX uq_oauth_authorizations_code ON oauth_authorizations USING btree (code_hash) WHERE (code_hash IS NOT NULL);
CREATE UNIQUE INDEX uq_share_grants_email ON share_grants USING btree (share_id, lower(email)) WHERE (email IS NOT NULL);
CREATE UNIQUE INDEX uq_share_grants_user ON share_grants USING btree (share_id, user_id) WHERE (user_id IS NOT NULL);
CREATE UNIQUE INDEX uq_users_provider ON users USING btree (auth_provider, provider_subject);
CREATE TRIGGER thumbnail_data_reset AFTER DELETE ON site_data FOR EACH ROW EXECUTE FUNCTION advance_thumbnail_data_epoch();
ALTER TABLE ONLY builds
    ADD CONSTRAINT builds_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_context_assets
    ADD CONSTRAINT comment_context_assets_message_id_fkey FOREIGN KEY (message_id) REFERENCES comment_messages(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_mentions
    ADD CONSTRAINT comment_mentions_mentioned_user_id_fkey FOREIGN KEY (mentioned_user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_mentions
    ADD CONSTRAINT comment_mentions_message_id_fkey FOREIGN KEY (message_id) REFERENCES comment_messages(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_messages
    ADD CONSTRAINT comment_messages_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES users(id);
ALTER TABLE ONLY comment_messages
    ADD CONSTRAINT comment_messages_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES users(id);
ALTER TABLE ONLY comment_messages
    ADD CONSTRAINT comment_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES comment_threads(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES comment_messages(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_read_messages
    ADD CONSTRAINT comment_read_messages_message_id_fkey FOREIGN KEY (message_id) REFERENCES comment_messages(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_read_messages
    ADD CONSTRAINT comment_read_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_read_scopes
    ADD CONSTRAINT comment_read_scopes_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_read_scopes
    ADD CONSTRAINT comment_read_scopes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_spaces
    ADD CONSTRAINT comment_spaces_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_spaces
    ADD CONSTRAINT comment_spaces_site_id_share_id_fkey FOREIGN KEY (site_id, share_id) REFERENCES site_shares(site_id, id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_spaces
    ADD CONSTRAINT comment_spaces_site_id_version_id_fkey FOREIGN KEY (site_id, version_id) REFERENCES versions(site_id, id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_subscriptions
    ADD CONSTRAINT comment_subscriptions_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES comment_threads(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_subscriptions
    ADD CONSTRAINT comment_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY comment_threads
    ADD CONSTRAINT comment_threads_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE ONLY comment_threads
    ADD CONSTRAINT comment_threads_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES users(id);
ALTER TABLE ONLY comment_threads
    ADD CONSTRAINT comment_threads_result_version_id_fkey FOREIGN KEY (result_version_id) REFERENCES versions(id) ON DELETE SET NULL;
ALTER TABLE ONLY comment_threads
    ADD CONSTRAINT comment_threads_space_id_fkey FOREIGN KEY (space_id) REFERENCES comment_spaces(id) ON DELETE CASCADE;
ALTER TABLE ONLY connector_google_oauth
    ADD CONSTRAINT connector_google_oauth_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY connector_model_usage
    ADD CONSTRAINT connector_model_usage_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY device_grants
    ADD CONSTRAINT device_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_assignments
    ADD CONSTRAINT folder_assignments_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_assignments
    ADD CONSTRAINT folder_assignments_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_assignments
    ADD CONSTRAINT folder_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY folders
    ADD CONSTRAINT folders_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY main_link_passcodes
    ADD CONSTRAINT main_link_passcodes_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY notification_events
    ADD CONSTRAINT notification_events_next_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id);
ALTER TABLE ONLY notification_events
    ADD CONSTRAINT notification_events_next_message_id_fkey FOREIGN KEY (message_id) REFERENCES comment_messages(id) ON DELETE CASCADE;
ALTER TABLE ONLY oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY oauth_tokens
    ADD CONSTRAINT oauth_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY sites
    ADD CONSTRAINT official_site_version_fk FOREIGN KEY (id, official_version_id) REFERENCES versions(site_id, id) ON DELETE SET NULL (official_version_id) NOT VALID;
ALTER TABLE ONLY publish_tokens
    ADD CONSTRAINT publish_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY reactions
    ADD CONSTRAINT reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES comment_messages(id) ON DELETE CASCADE;
ALTER TABLE ONLY reactions
    ADD CONSTRAINT reactions_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY reactions
    ADD CONSTRAINT reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);
ALTER TABLE ONLY role_bindings
    ADD CONSTRAINT role_bindings_resource_site_id_fkey FOREIGN KEY (resource_site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY role_bindings
    ADD CONSTRAINT role_bindings_resource_tenant_id_fkey FOREIGN KEY (resource_tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE ONLY role_bindings
    ADD CONSTRAINT role_bindings_role_id_resource_type_fkey FOREIGN KEY (role_id, resource_type) REFERENCES roles(id, resource_type);
ALTER TABLE ONLY role_bindings
    ADD CONSTRAINT role_bindings_subject_tenant_id_fkey FOREIGN KEY (subject_tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE ONLY role_bindings
    ADD CONSTRAINT role_bindings_subject_user_id_fkey FOREIGN KEY (subject_user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY role_permissions
    ADD CONSTRAINT role_permissions_permission_code_fkey FOREIGN KEY (permission_code) REFERENCES permissions(code);
ALTER TABLE ONLY role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES roles(id);
ALTER TABLE ONLY roles
    ADD CONSTRAINT roles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
ALTER TABLE ONLY s3_version_files
    ADD CONSTRAINT s3_version_files_site_id_digest_fkey FOREIGN KEY (site_id, digest) REFERENCES s3_content(site_id, digest);
ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY share_access_receipts
    ADD CONSTRAINT share_access_receipts_space_id_fkey FOREIGN KEY (space_id) REFERENCES comment_spaces(id) ON DELETE CASCADE;
ALTER TABLE ONLY share_access_receipts
    ADD CONSTRAINT share_access_receipts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
ALTER TABLE ONLY share_access_receipts
    ADD CONSTRAINT share_access_receipts_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY share_grants
    ADD CONSTRAINT share_grants_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY share_grants
    ADD CONSTRAINT share_grants_share_id_fkey FOREIGN KEY (share_id) REFERENCES site_shares(id) ON DELETE CASCADE;
ALTER TABLE ONLY share_grants
    ADD CONSTRAINT share_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY share_views
    ADD CONSTRAINT share_views_share_id_fkey FOREIGN KEY (share_id) REFERENCES site_shares(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_shares
    ADD CONSTRAINT shares_site_version_fk FOREIGN KEY (site_id, version_id) REFERENCES versions(site_id, id) ON DELETE CASCADE NOT VALID;
ALTER TABLE ONLY sharing_defaults
    ADD CONSTRAINT sharing_defaults_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE ONLY sharing_scopes
    ADD CONSTRAINT sharing_scopes_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE;
ALTER TABLE ONLY sharing_scopes
    ADD CONSTRAINT sharing_scopes_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_comment_settings
    ADD CONSTRAINT site_comment_settings_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_comment_settings
    ADD CONSTRAINT site_comment_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id);
ALTER TABLE ONLY site_connectors
    ADD CONSTRAINT site_connectors_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_data
    ADD CONSTRAINT site_data_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_details
    ADD CONSTRAINT site_details_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_details
    ADD CONSTRAINT site_details_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY site_files
    ADD CONSTRAINT site_files_hash_fkey FOREIGN KEY (hash) REFERENCES texts(hash);
ALTER TABLE ONLY site_files
    ADD CONSTRAINT site_files_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_index
    ADD CONSTRAINT site_index_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_previews
    ADD CONSTRAINT site_previews_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_previews
    ADD CONSTRAINT site_previews_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY site_shares
    ADD CONSTRAINT site_shares_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY site_shares
    ADD CONSTRAINT site_shares_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_shares
    ADD CONSTRAINT site_shares_version_id_fkey FOREIGN KEY (version_id) REFERENCES versions(id);
ALTER TABLE ONLY site_sharing_state
    ADD CONSTRAINT site_sharing_state_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_sharing_state
    ADD CONSTRAINT site_sharing_state_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_sharing_state
    ADD CONSTRAINT site_sharing_state_source_id_fkey FOREIGN KEY (source_id) REFERENCES sharing_scopes(id) ON DELETE SET NULL;
ALTER TABLE ONLY site_tags
    ADD CONSTRAINT site_tags_added_by_fkey FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY site_tags
    ADD CONSTRAINT site_tags_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_texts
    ADD CONSTRAINT site_texts_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY site_thumbnails
    ADD CONSTRAINT site_thumbnails_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY sites
    ADD CONSTRAINT sites_official_version_fk FOREIGN KEY (official_version_id) REFERENCES versions(id) ON DELETE SET NULL;
ALTER TABLE ONLY sites
    ADD CONSTRAINT sites_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY sites
    ADD CONSTRAINT sites_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) NOT VALID;
ALTER TABLE ONLY tenant_members
    ADD CONSTRAINT tenant_members_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
ALTER TABLE ONLY tenant_members
    ADD CONSTRAINT tenant_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY user_notifications
    ADD CONSTRAINT user_notifications_next_event_id_fkey FOREIGN KEY (event_id) REFERENCES notification_events(id) ON DELETE CASCADE;
ALTER TABLE ONLY user_notifications
    ADD CONSTRAINT user_notifications_next_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY user_site_pins
    ADD CONSTRAINT user_site_pins_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE ONLY user_site_pins
    ADD CONSTRAINT user_site_pins_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY versions
    ADD CONSTRAINT versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY versions
    ADD CONSTRAINT versions_site_id_fkey FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;
${permissions}
${tenants}
INSERT INTO roles VALUES ('platform-admin', 'platform-admin', 'platform', NULL, true, 'platform-admin', 0);
INSERT INTO roles VALUES ('tenant-admin', 'tenant-admin', 'tenant', NULL, true, 'tenant-admin', 0);
INSERT INTO roles VALUES ('tenant-member', 'tenant-member', 'tenant', NULL, true, 'tenant-member', 0);
INSERT INTO roles VALUES ('owner', 'owner', 'site', NULL, true, 'owner', 0);
INSERT INTO roles VALUES ('site-admin', 'site-admin', 'site', NULL, true, 'site-admin', 0);
INSERT INTO roles VALUES ('editor', 'editor', 'site', NULL, true, 'editor', 0);
INSERT INTO roles VALUES ('commenter', 'commenter', 'site', NULL, true, 'commenter', 0);
INSERT INTO roles VALUES ('viewer', 'viewer', 'site', NULL, true, 'viewer', 0);
${rolePermissions}
INSERT INTO tag_groups VALUES ('project', 'Project', 0, 0);
INSERT INTO tag_groups VALUES ('type', 'Type', 1, 0);
`;
