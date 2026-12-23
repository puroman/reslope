export const personalPrefix = "ahp_", accessPrefix = "aho_";
export const deviceLifetime = 600_000, pollSeconds = 5;

export function userCode(bytes: Uint8Array) {
  const alphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
  const letters = Array.from(bytes, byte => alphabet.charAt(byte % alphabet.length));
  letters.splice(4, 0, "-");
  return letters.join("");
}

export const tokenSession = ({ id }: { id: string }) => /^(?:oat|pt):/.test(id);
export function bearer(header: string | null, prefix = "") {
  if (!header?.startsWith("Bearer ")) return null;
  const value = header.slice(7).trim();
  return value && value.startsWith(prefix) ? value : null;
}
