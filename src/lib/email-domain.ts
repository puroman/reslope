export function emailDomainAllowed(email: string | null | undefined, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true;
  const at = email?.lastIndexOf("@") ?? -1;
  if (!email || at < 1) return false;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return allowed.some((d) => domain === d || domain.endsWith(`.${d}`));
}

export function isGuestIdentity(user: { email?: string | null; emailVerified?: boolean } | null | undefined, allowed: readonly string[]): boolean {
  return allowed.length > 0 && !(Boolean(user?.emailVerified) && emailDomainAllowed(user?.email, allowed));
}

export function teamEmailSql(alias: string, allowed: readonly string[], first: number): { sql: string; params: string[] } {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error("Invalid SQL alias");
  const escape = (value: string) => value.replace(/[\\%_]/g, "\\$&");
  const params = allowed.flatMap((d) => [`%@${escape(d)}`, `%@%.${escape(d)}`]);
  const likes = params.map((_, i) => `lower(${alias}.email) LIKE $${first + i} ESCAPE '\\'`).join(" OR ");
  return { sql: `(${alias}.email_verified AND ${alias}.email IS NOT NULL AND (${likes || "1=0"}))`, params };
}
