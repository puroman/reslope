import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "@/lib/config";

export type SecretContext = Readonly<{
  artifactId: string;
  connectorName: string;
  host: string;
  googleOwnerId?: string;
  linearOwnerId?: string;
}>;

export type SealedSecret = Readonly<{
  sealed: Buffer;
  wrappedKey: Buffer;
  keyVersion: string;
}>;

const algorithm = "aes-256-gcm";
const keyBytes = 32;
const nonceBytes = 12;
const tagBytes = 16;

function associatedData(context: SecretContext, keyVersion: string, purpose: "value" | "data-key"): Buffer {
  const fields = [context.artifactId, context.connectorName, context.host];
  if (fields.some((field) => typeof field !== "string" || field.length === 0)) {
    throw new Error("Provider key context requires an artifact ID, connector name and host.");
  }
  return Buffer.from(JSON.stringify(["artifact-provider-key-v1", purpose, keyVersion, ...fields,
    ...(context.linearOwnerId === undefined ? [] : ["linear", context.linearOwnerId]),
    ...(context.googleOwnerId === undefined ? [] : ["google_docs", context.googleOwnerId]),
  ]));
}

function encrypt(value: Buffer, key: Buffer, aad: Buffer): Buffer {
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv(algorithm, key, nonce, { authTagLength: tagBytes });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
}

function decrypt(bytes: Buffer, key: Buffer, aad: Buffer): Buffer {
  const bodyOffset = nonceBytes + tagBytes;
  const body = bytes.subarray(bodyOffset);
  const decipher = createDecipheriv(algorithm, key, bytes.subarray(0, nonceBytes), { authTagLength: tagBytes });
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(nonceBytes, bodyOffset));
  const out = Buffer.alloc(body.length);
  const head = decipher.update(body);
  try {
    head.copy(out);
    const tail = decipher.final();
    tail.copy(out, head.length);
    tail.fill(0);
    return out;
  } catch (error) {
    out.fill(0);
    throw error;
  } finally {
    head.fill(0);
  }
}

export function seal(value: string, context: SecretContext): SealedSecret {
  const active = config.artifactSecretKeys.entries().next().value;
  if (!active) throw new Error("RESLOPE_SECRET_KEYS must be configured to seal provider keys.");
  const [keyVersion, masterKey] = active;
  const valueAad = associatedData(context, keyVersion, "value");
  const keyAad = associatedData(context, keyVersion, "data-key");

  const dataKey = randomBytes(keyBytes);
  const plaintext = Buffer.from(value, "utf8");
  try {
    return {
      keyVersion,
      sealed: encrypt(plaintext, dataKey, valueAad),
      wrappedKey: encrypt(dataKey, masterKey, keyAad),
    };
  } catch {
    throw new Error("Could not seal the provider key.");
  } finally {
    dataKey.fill(0);
    plaintext.fill(0);
  }
}

export function open(record: SealedSecret, context: SecretContext): string {
  const { keyVersion, wrappedKey, sealed } = record;
  const masterKey = config.artifactSecretKeys.get(keyVersion);
  if (!masterKey) throw new Error("The master key for this provider key is unavailable.");
  const valueAad = associatedData(context, keyVersion, "value");
  const keyAad = associatedData(context, keyVersion, "data-key");

  let dataKey: Buffer | undefined;
  let plaintext: Buffer | undefined;
  try {
    dataKey = decrypt(wrappedKey, masterKey, keyAad);
    plaintext = decrypt(sealed, dataKey, valueAad);
    return plaintext.toString("utf8");
  } catch {
    throw new Error("Could not open the sealed provider key.");
  } finally {
    dataKey?.fill(0);
    plaintext?.fill(0);
  }
}
