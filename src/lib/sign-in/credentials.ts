export const personalPrefix = "ahp_", accessPrefix = "aho_";
/** What an ordinary token may do: everything that its person may do with their artifacts, or only read. */
export const TOKEN_ACCESS = ["full", "read"] as const;
export type TokenAccess = typeof TOKEN_ACCESS[number];
/** Kept in place of the scopes. It is no power, and a token with powers never has it. */
const readOnly = "read";
export const accessText = (access: TokenAccess) => access === "read" ? readOnly : null;
export const tokenAccess = (stored: string | null): TokenAccess => stored?.split(" ").includes(readOnly) ? "read" : "full";
/** Follows the prefix in the secret of a personal token that can only read. A random secret has no such dot. */
export const readMark = "read.";
export const deviceLifetime = 600_000, pollSeconds = 5;

export function userCode(bytes: Uint8Array) {
  const alphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
  const letters = Array.from(bytes, byte => alphabet.charAt(byte % alphabet.length));
  letters.splice(4, 0, "-");
  return letters.join("");
}

export const tokenSession = ({ id }: { id: string }) => /^(?:oat|pt|agt):/.test(id);
export function bearer(header: string | null, prefix = "") {
  if (!header?.startsWith("Bearer ")) return null;
  const value = header.slice(7).trim();
  return value && value.startsWith(prefix) ? value : null;
}
