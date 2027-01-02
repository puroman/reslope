// The management credential: an exchange with the sign-in provider of this server, or a command on the machine itself.
import { MANAGER_PREFIX } from "@reslope/contracts/site-operations";
import { jwtVerify, type JWTPayload } from "jose";
import { config } from "@/lib/config";
import { secret, sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { forbidden, SiteError } from "@/lib/hosted-sites/errors";
import { notify, writeAudit } from "@/lib/hosted-sites/ledger";
import { insertManager, managerName, revokeManager, type Manager } from "@/lib/hosted-sites/managers";
import { createId } from "@/lib/metadata-model";
import { claimJti, issuerKeys } from "@/lib/oauth-ema";
import type { RbacQuery } from "@/lib/rbac-store";
import { judgeSignIn, signInRules } from "@/lib/sign-in-policy";
import { handle } from "./context";

const DAY = 86_400_000, LIFETIME = 90 * DAY;
/** A token made for this exchange is used at once. An older or longer one is an ordinary token that somebody reuses. */
const MOST_SECONDS = 3600, SKEW = 60;
const refused = (message: string) => new SiteError(401, "invalid_token", message);

export async function verifyManagementToken(token: string, now: number) {
  const rules = config.managementOidc;
  if (!rules?.issuer) throw new SiteError(404, "not_configured", "This server has no RESLOPE_MANAGEMENT_OIDC_AUDIENCE. On an install with a single owner, run `reslope-server grants bootstrap` in the API container.");
  const { issuer, audience, scope } = rules;
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, await issuerKeys(issuer, now), {
      issuer, audience, algorithms: ["RS256", "ES256", "PS256", "EdDSA"], clockTolerance: SKEW, currentDate: new Date(now), requiredClaims: ["sub", "jti", "exp", "iat"],
    }));
  } catch { throw refused("The sign-in provider did not issue this token for the management of this server, or it has expired."); }
  const { sub, jti, exp, iat, aud } = payload as JWTPayload & { exp: number; iat: number; jti: string; sub: string };
  if ((Array.isArray(aud) ? aud.length : 1) !== 1) throw refused("The token must name the management audience alone.");
  const scopes = typeof payload.scope === "string" ? payload.scope.split(" ") : Array.isArray(payload.scp) ? payload.scp : [];
  if (!scopes.includes(scope)) throw refused(`The token does not have the scope ${scope}.`);
  if (payload.email_verified !== true) throw refused("The e-mail address of the token is not verified.");
  if (iat > now / 1000 + SKEW || exp - iat > MOST_SECONDS) throw refused("The token is not short-lived.");
  const [user] = await rbacQuery("SELECT id,email,email_verified FROM users WHERE auth_provider='oidc' AND provider_subject=$1 AND disabled_at IS NULL", [sub]);
  if (!user || judgeSignIn({ email: user.email as string | null, emailVerified: !!user.email_verified }, signInRules()) === "refused") throw refused("No active account here belongs to this token.");
  // Last, so that a token which was refused for another reason is not spent.
  if (!await claimJti(issuer, jti, exp, now)) throw refused("This token was already used.");
  return String(user.id);
}

/** Saves the credential with its log entry and tells the account about it. The secret exists only in the answer. */
async function issue(q: RbacQuery, userId: string, origin: Manager["origin"], now: number) {
  const credential = MANAGER_PREFIX + secret(32), id = sha256hex(credential), expiresAt = now + LIFETIME;
  await insertManager(q, { id, userId, origin, createdAt: now, expiresAt });
  await writeAudit(q, { userId, ownerId: userId, credentialId: managerName(id), credentialName: "Management credential", via: origin === "local" ? "cli" : "http",
    action: "management_credential_create", after: { origin, expiresAt }, result: "done", requestId: createId("req") }, now);
  await notify(q, userId, `A management credential for your account was created ${origin === "local" ? "on the server itself" : "with your sign-in provider"}. It can give agents access to your sites. If this was not you, ask your administrator to disable it.`, null, now);
  return { credential, expiresAt };
}

/** The accounts that can sign in now. Somebody who was invited but has never come is not one of them. */
export async function activeAccounts(q: RbacQuery): Promise<string[]> {
  const rules = signInRules(), rows = await q("SELECT id,email,email_verified FROM users WHERE disabled_at IS NULL ORDER BY id");
  return rows.filter(row => config.localMode || judgeSignIn({ email: row.email as string | null, emailVerified: !!row.email_verified }, rules) !== "refused").map(row => String(row.id));
}

/** The accounts that run this server. */
export async function administrators(q: RbacQuery): Promise<string[]> {
  const found: string[] = [];
  for (const email of config.adminEmails) for (const { id } of await q("SELECT id FROM users WHERE LOWER(email)=$1 AND email_verified=TRUE AND disabled_at IS NULL", [email])) found.push(String(id));
  return found;
}

/** For the command in the API container. Whoever can run it owns the server, which is the owner of the account only where there is a single one. */
export async function bootstrapManager(q: RbacQuery, email: string, now: number) {
  if (config.cloud) throw forbidden("multi_user", "This command is off on Reslope Cloud.");
  const accounts = await activeAccounts(q);
  if (accounts.length !== 1) throw forbidden("multi_user", "This command works only where a single account can sign in. Each person uses the sign-in provider instead.");
  const [user] = await q("SELECT id FROM users WHERE id=$1 AND email_verified=TRUE AND LOWER(email)=LOWER($2)", [accounts[0], email.trim()]);
  if (!user) throw forbidden("unknown_account", "The single account of this server has another e-mail address.");
  return issue(q, accounts[0], "local", now);
}

export const managementHandlers = {
  management_credential_create: handle("management_credential_create", {
    async prepare({ caller, now }, { idToken }) {
      // Whoever works with a token of another kind never receives a credential that can make tokens, whosever it would be.
      if (caller && caller.kind !== "person") throw forbidden("credential_not_accepted", "Send this request without another token. Neither an agent token nor the operator token can obtain a management credential.");
      return verifyManagementToken(idToken, now);
    },
    run: ({ q, now }, _input, userId) => issue(q, userId, "oidc", now),
  }),
  management_credential_revoke: handle("management_credential_revoke", {
    async run({ q, caller, now, record }) {
      if (caller?.kind !== "manager") throw forbidden("management_credential_required", "Send the management credential that should end.");
      await revokeManager(q, caller.managerId, now);
      await record({ target: caller.credentialId });
      return { revoked: true };
    },
  }),
};
