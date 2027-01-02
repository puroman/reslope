// A secret that the server has to use again. With RESLOPE_SECRET_KEYS it is encrypted, and a copy of the database alone does not open it.
import { config } from "@/lib/config";
import { open, seal, type SecretContext } from "@/lib/secret-box";

export function keepSecret(value: string, context: SecretContext): string {
  if (!config.artifactSecretKeys.size) return JSON.stringify({ plain: value });
  const { sealed, wrappedKey, keyVersion } = seal(value, context);
  return JSON.stringify({ sealed: sealed.toString("base64"), key: wrappedKey.toString("base64"), version: keyVersion });
}
export function openSecret(kept: string, context: SecretContext): string {
  const { plain, sealed, key, version } = JSON.parse(kept) as Record<string, string | undefined>;
  return plain ?? open({ sealed: Buffer.from(sealed!, "base64"), wrappedKey: Buffer.from(key!, "base64"), keyVersion: version! }, context);
}
