import { randomBytes } from "node:crypto";
import type { AdminActor } from "@/lib/admin";
import { config } from "@/lib/config";
import { joinTransaction, rbacQuery } from "@/lib/db";
import { createId } from "@/lib/metadata-model";

const newSecret = () => randomBytes(32).toString("hex");

/** The secret behind every access key. The first server to start stores it, and the others adopt it. */
export async function previewSecret(): Promise<{ secret: string; revision: string; updatedAt: number }> {
  for (const mayCreate of [true, false]) {
    const [row] = await rbacQuery("SELECT secret,revision,updated_at FROM preview_secret WHERE id='active'");
    if (row) return { secret: String(row.secret), revision: String(row.revision), updatedAt: Number(row.updated_at) };
    if (mayCreate) await rbacQuery("INSERT INTO preview_secret(id,secret,revision,updated_at) VALUES('active',$1,$2,$3) ON CONFLICT(id) DO NOTHING",
      [config.previewSigningSecret || newSecret(), createId("pkey"), Date.now()]);
  }
  throw new Error("The preview secret could not be stored");
}

export async function previewSecretStatus() {
  const { revision, updatedAt } = await previewSecret();
  return { revision, updatedAt };
}

/** Ends every key in use. Two administrators rotating at once replace the secret only once. */
export function rotatePreviewSecret(expectedRevision: string, actor: AdminActor) {
  const next = { revision: createId("pkey"), updatedAt: Date.now() };
  return joinTransaction(async q => {
    const replaced = await q("UPDATE preview_secret SET secret=$1,revision=$2,updated_at=$3 WHERE id='active' AND revision=$4 RETURNING revision",
      [newSecret(), next.revision, next.updatedAt, expectedRevision]);
    if (!replaced.length) throw Object.assign(new Error("Preview key changed; refresh before rotating again"), { statusCode: 409 });
    await q("INSERT INTO admin_log(id,actor_kind,actor_user_id,action,target_kind,target_id,reason,ip,created_at,token_id) VALUES($1,$2,$3,'settings.update','system','preview-key',$4,NULL,$5,$6)",
      [createId("adm"), actor.kind, actor.userId, "Rotated preview key", next.updatedAt, actor.tokenId ?? null]);
    return next;
  });
}
