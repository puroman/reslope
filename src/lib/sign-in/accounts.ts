import type { Session } from "@/lib/types";
import { accessText, TOKEN_ACCESS, type TokenAccess } from "./credentials";
import { AuthError, EditForbiddenError } from "./errors";

type Entry = { id: string; name: string; userId: string; createdAt: number; scopes?: string | null; expiresAt?: number | null };
export function personalTokens(store: {
  listPublishTokens(user: string): Promise<Entry[]>;
  insertPublishToken(row: Entry): Promise<void>;
}, generate: (access: TokenAccess) => string, digest: (value: string) => string, now: () => number) {
  return async (userId: string, label: unknown, asked: unknown = "full", expiresAt: number | null = null) => {
    const name = typeof label === "string" ? label.trim() : "";
    if (!name || name.length > 80) return { error: "Enter a token name of 1 to 80 characters" };
    const access = TOKEN_ACCESS.find(known => known === asked);
    if (!access) return { error: `Give access as ${TOKEN_ACCESS.join(" or ")}` };
    if ((await store.listPublishTokens(userId)).length >= 100) return { error: "Remove an existing token to stay within the limit of 100" };
    const token = generate(access), id = digest(token);
    await store.insertPublishToken({ userId, id, name, createdAt: now(), scopes: accessText(access), expiresAt });
    return { token, id, access, expiresAt };
  };
}

export function signedIn(session: Session | null) {
  if (!session) throw new AuthError("Sign in to see your anonymous artifacts");
  return session;
}

export function destination(value: unknown) {
  return typeof value === "string" && value !== "anonymous" ? value : null;
}

export function requireMembership(active: boolean, member: boolean) {
  if (!active || !member) throw new EditForbiddenError("Both tenants must be active and you must belong to the destination");
}
