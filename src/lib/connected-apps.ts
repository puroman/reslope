import { createHash } from "node:crypto";
import { clients, noteClientUse, secrets } from "./client-directory";
import { rbacTransaction } from "./db";
import { OauthError } from "./delegation/scopes";
import * as accounts from "./db-accounts";
import { grants, type Revocations } from "./delegation/grants";
import { emaEnabled, JWT_BEARER_GRANT, verifyEmaAssertion } from "./oauth-ema";
import { OAUTH_ACCESS_TOKEN_PREFIX } from "./publish-token";

// A replay must see the tokens from the first exchange before it revokes them.
// A refusal can itself spend a code or revoke a grant, so commit those writes.
async function atomic<T>(work: (writes: Revocations) => Promise<T>): Promise<T> {
  const result = await rbacTransaction(async query => {
    // The standalone revocation helpers acquire this same lock.
    const revoke = async (at: number, where: string, ...values: string[]) => (await query(
      `UPDATE oauth_tokens SET revoked_at=$1 WHERE revoked_at IS NULL AND ${where} RETURNING id`, [at, ...values])).length;
    try {
      return await work({
        revokeOauthGrant: (grant, at) => revoke(at, "grant_id=$2", grant),
        revokeOauthGrantsForClient: (user, client, at, keep) =>
          revoke(at, "user_id=$2 AND client_id=$3 AND grant_id<>$4", user, client, keep),
      });
    } catch (error) {
      if (error instanceof OauthError) return error;
      throw error;
    }
  });
  if (result instanceof OauthError) throw result;
  return result;
}

export const connections = grants({
  atomic,
  ...accounts, ...secrets, noteClientUse, now: () => Date.now(), callback: clients.callback,
  challenge: proof => createHash("sha256").update(proof).digest("base64url"),
  accessPrefix: OAUTH_ACCESS_TOKEN_PREFIX, verify: verifyEmaAssertion,
  assertionType: () => emaEnabled() ? JWT_BEARER_GRANT : null,
});
