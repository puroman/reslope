/** What a personal token may be asked to do beyond an ordinary one. OAuth and its discovery do not know these names. */
export const TOKEN_SCOPES = ["sign-ins", "workspaces", "admin", "artifacts", "connectors"] as const;
export type TokenScope = typeof TOKEN_SCOPES[number];
export const scopedLifetime = 30 * 86_400_000;

/** In the list of a program that asks for less than an ordinary token has. It stands alone, and is no power. */
export const READ_SCOPE = "read";
/** One spelling for the same choice, as the database keeps it. Undefined for anything but a list of known names. */
export function scopeText(value: unknown): string | undefined {
  if (Array.isArray(value) && value.length && value.every(name => name === READ_SCOPE)) return READ_SCOPE;
  if (!Array.isArray(value) || !value.every(name => TOKEN_SCOPES.includes(name))) return undefined;
  return TOKEN_SCOPES.filter(name => value.includes(name)).join(" ");
}
export const scopeList = (stored: string | null) => TOKEN_SCOPES.filter(name => stored?.split(" ").includes(name));
/** What a program asked for, as the person sees it before they allow it. */
export const askedScopes = (stored: string | null) => stored === READ_SCOPE ? [READ_SCOPE] : scopeList(stored);

/** The name a program gives itself: null for none, undefined for one that could disguise what the page says. */
export function programName(value: unknown): string | null | undefined {
  if (value == null) return null;
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  // Control, direction and other invisible characters, and line breaks.
  if ([...name].length > 60 || /[\p{C}\p{Zl}\p{Zp}]/u.test(name)) return undefined;
  return name || null;
}
