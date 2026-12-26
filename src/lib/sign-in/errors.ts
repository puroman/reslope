export class AuthError extends Error {
  name = "AuthError";
  readonly statusCode = 401;
  constructor(message = "unauthorized") { super(message); }
}

export class EditForbiddenError extends Error {
  name = "EditForbiddenError";
  readonly statusCode = 403;
  constructor(message = "An editable link is required to change this site") { super(message); }
}

export class InsufficientScopeError extends Error {
  name = "InsufficientScopeError";
  readonly code = "insufficient_scope";
  readonly statusCode = 403;
  constructor(readonly scope: string, readonly grantedScopes: readonly string[] = [], message = `To continue, grant this connection the ${scope} scope`) {
    super(message);
  }
}

/** The token was given the power, but its person lacks the role behind it. A new token does not help. */
export class RoleRequiredError extends EditForbiddenError {
  name = "RoleRequiredError";
  readonly code = "role_required";
  constructor(readonly scope: string) { super("This account does not have the role that this power needs"); }
}

/** Every code begins with `token_`: by that the command line knows that the token is the reason. */
export class TokenRejectedError extends AuthError {
  name = "TokenRejectedError";
  constructor(readonly code: "token_expired" | "token_revoked" | "token_unknown" | "token_not_admitted", message: string) { super(message); }
}

export function rejectBearer(personal: boolean, status: string): never {
  if (status === "expired") throw new TokenRejectedError("token_expired", personal
    ? "This token has ended. Request a new token here with POST /api/v1/device/start."
    : "Access expired. Refresh the token or reconnect your MCP client.");
  const revoked = status === "revoked";
  const reason = revoked ? "The account revoked this token." : "Unrecognized token. It may belong to a different deployment.";
  const action = personal ? "Request a new token here with POST /api/v1/device/start." : "Reconnect your MCP client.";
  throw new TokenRejectedError(revoked ? "token_revoked" : "token_unknown", reason + " " + action + " To publish anonymously, omit Authorization.");
}
