import { createHash, randomBytes } from "node:crypto";
import { config } from "./config";
import { syncGuestMarkers } from "./guest-markers";
import type { RbacQuery } from "./rbac-store";
import { EDITOR_MANAGEMENT_PERMISSIONS } from "./rbac";
import { installViewerAccess } from "./sharing/viewer-access";

export class UnsupportedSchemaError extends Error {
  constructor() {
    super("Unsupported database schema. Reslope 0.1 requires a fresh database or a matching Reslope backup.");
  }
}

export async function initializeSchema(q: RbacQuery, schema: string, install: () => void | Promise<void>) {
  await q("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at BIGINT NOT NULL)");
  const rows = await q("SELECT id,checksum FROM schema_migrations");
  const checksum = createHash("sha256").update(schema).digest("hex");
  if (!rows.length) {
    await install();
    await q("INSERT INTO artifact_data_identity_secret(id,secret) VALUES('active',$1)", [randomBytes(32).toString("hex")]);
    await q("INSERT INTO schema_migrations(id,checksum,applied_at) VALUES('0001-reslope',$1,$2)", [checksum, Date.now()]);
  } else if (rows.length !== 1 || rows[0].id !== "0001-reslope" || rows[0].checksum !== checksum) {
    throw new UnsupportedSchemaError();
  }
  await syncGuestMarkers(q, config.allowedEmailDomains);
  await syncEditorPermissions(q);
  await installViewerAccess(q);
}

/** Grants added after the frozen 0001 catalog; idempotent on every start. */
export async function syncEditorPermissions(q: RbacQuery) {
  for (const permission of EDITOR_MANAGEMENT_PERMISSIONS)
    await q("INSERT INTO role_permissions(role_id,permission_code) VALUES('editor',$1) ON CONFLICT DO NOTHING", [permission]);
}
