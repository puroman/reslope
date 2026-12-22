import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { safeEqual, sha256hex } from "@/lib/crypto";
import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // No 0/O or 1/I/L, which people mistype.
const PROOF_LIFETIME_MS = 12 * 60 * 60 * 1000;
const NONCE_BYTES = 12, TAG_BYTES = 16;

export const newPasscode = (length = 6) => Array.from(randomBytes(length), byte => ALPHABET[byte % ALPHABET.length]).join("");
export const hashPasscode = (code: string) => sha256hex(code.trim().toUpperCase());

/** A main link's code. The id changes with the code and is what a visitor's proof names. */
export interface MainPasscode { id: string; hash: string; sealed: string }

async function serverKey(q: RbacQuery): Promise<Buffer> {
  const read = () => q("SELECT secret FROM main_passcode_secret WHERE id='active'");
  let [row] = await read();
  if (!row) {
    await q("INSERT INTO main_passcode_secret(id,secret) VALUES('active',$1) ON CONFLICT(id) DO NOTHING", [randomBytes(32).toString("hex")]);
    [row] = await read();
  }
  return Buffer.from(String(row.secret), "hex");
}

const boundTo = (siteId: string, id: string) => Buffer.from(`main-passcode-v1|${siteId}|${id}`);

export async function readMainPasscode(q: RbacQuery, siteId: string): Promise<MainPasscode | null> {
  const [row] = await q("SELECT id,ciphertext,passcode_hash FROM main_link_passcodes WHERE site_id=$1", [siteId]);
  return row ? { id: String(row.id), hash: String(row.passcode_hash), sealed: String(row.ciphertext) } : null;
}

export async function revealMainPasscode(q: RbacQuery, siteId: string): Promise<string | null> {
  const stored = await readMainPasscode(q, siteId);
  if (!stored) return null;
  const sealed = Buffer.from(stored.sealed, "base64url"), body = NONCE_BYTES + TAG_BYTES;
  const decipher = createDecipheriv("aes-256-gcm", await serverKey(q), sealed.subarray(0, NONCE_BYTES));
  decipher.setAAD(boundTo(siteId, stored.id));
  decipher.setAuthTag(sealed.subarray(NONCE_BYTES, body));
  return decipher.update(sealed.subarray(body), undefined, "utf8") + decipher.final("utf8");
}

/** Gives a main link that asks for a code one if it has none, and drops the code otherwise. */
export async function syncMainPasscode(q: RbacQuery, siteId: string, asked: boolean): Promise<void> {
  if (!asked) await q("DELETE FROM main_link_passcodes WHERE site_id=$1", [siteId]);
  else if (!await readMainPasscode(q, siteId)) await replaceMainPasscode(q, siteId);
}

/** Stores a new code. Every proof of the previous one stops working. */
export async function replaceMainPasscode(q: RbacQuery, siteId: string): Promise<void> {
  const previous = await readMainPasscode(q, siteId);
  let code: string;
  do code = newPasscode(); while (previous?.hash === hashPasscode(code));
  const id = createId("mcode"), nonce = randomBytes(NONCE_BYTES), cipher = createCipheriv("aes-256-gcm", await serverKey(q), nonce);
  cipher.setAAD(boundTo(siteId, id));
  const sealed = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  await q(
    `INSERT INTO main_link_passcodes(site_id,id,ciphertext,passcode_hash) VALUES($1,$2,$3,$4)
     ON CONFLICT(site_id) DO UPDATE SET id=excluded.id,ciphertext=excluded.ciphertext,passcode_hash=excluded.passcode_hash`,
    [siteId, id, Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString("base64url"), hashPasscode(code)],
  );
}

async function signature(q: RbacQuery, subject: string, expires: number): Promise<string> {
  return createHmac("sha256", await serverKey(q)).update(`${subject}|${expires}`).digest("base64url");
}

/** Proof that the server accepted a code. The subject must change when the code does. */
export async function provePasscode(q: RbacQuery, subject: string, now: number) {
  const expires = now + PROOF_LIFETIME_MS;
  return { proof: `${expires}.${await signature(q, subject, expires)}`, maxAge: PROOF_LIFETIME_MS / 1000 };
}

/** When a proof ends, or null if it is forged, expired or for another subject. */
export async function passcodeProofExpiry(q: RbacQuery, proof: string, subject: string, now: number): Promise<number | null> {
  const [until, digest, ...extra] = proof.split("."), expires = Number(until);
  if (!digest || extra.length || !Number.isSafeInteger(expires) || expires <= now || expires > now + PROOF_LIFETIME_MS) return null;
  return safeEqual(digest, await signature(q, subject, expires)) ? expires : null;
}
