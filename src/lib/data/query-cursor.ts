import { createCipheriv, createDecipheriv, createSecretKey, randomBytes } from "node:crypto";
import { MAX_DATA_SEGMENT_BYTES } from "@reslope/contracts/artifact-data";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_TOKEN_LENGTH = Math.ceil((IV_BYTES + TAG_BYTES + MAX_DATA_SEGMENT_BYTES + 22) * 4 / 3);

export type CursorOptions = {
  key: Uint8Array;
  scope: string;
};

type Anchor = { id: string; version: number };

export function createQueryCursor(options?: CursorOptions) {
  const key = createSecretKey(options?.key ?? randomBytes(32));
  const scope = options?.scope ?? "";
  if (key.symmetricKeySize !== 32 || (options && (!scope || typeof scope !== "string"))) {
    throw new TypeError("A shared document cursor requires a 32-byte key and a store scope.");
  }

  return {
    encode(binding: string, { id, version }: Anchor): string {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(JSON.stringify(["artifact-document-cursor-v1", scope, binding])));
      const encrypted = Buffer.concat([cipher.update(JSON.stringify([id, version]), "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
    },

    decode(binding: string, token: string): Anchor | undefined {
      if (token.length > MAX_TOKEN_LENGTH) return undefined;
      const encoded = Buffer.from(token, "base64url");
      if (encoded.length <= IV_BYTES + TAG_BYTES || encoded.toString("base64url") !== token) return undefined;
      try {
        const decipher = createDecipheriv(ALGORITHM, key, encoded.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(JSON.stringify(["artifact-document-cursor-v1", scope, binding])));
        decipher.setAuthTag(encoded.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        const plaintext = Buffer.concat([decipher.update(encoded.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
        const [id, version] = JSON.parse(plaintext.toString("utf8")) as [string, number];
        return { id, version };
      } catch {
        return undefined;
      }
    },
  };
}
