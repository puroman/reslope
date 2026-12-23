import type { Session } from "@/lib/types";
import { AuthError, EditForbiddenError } from "./errors";

type Entry = { id: string; name: string; userId: string; createdAt: number };
export function personalTokens(store: {
  listPublishTokens(user: string): Promise<Entry[]>;
  insertPublishToken(row: Entry): Promise<void>;
}, generate: () => string, digest: (value: string) => string, now: () => number) {
  return async (userId: string, label: unknown) => {
    const name = typeof label === "string" ? label.trim() : "";
    if (!name || name.length > 80) return { error: "Enter a token name of 1 to 80 characters" };
    if ((await store.listPublishTokens(userId)).length >= 100) return { error: "Remove an existing token to stay within the limit of 100" };
    const token = generate(), id = digest(token);
    await store.insertPublishToken({ userId, id, name, createdAt: now() });
    return { token, id };
  };
}

export function signedIn(session: Session | null) {
  if (!session) throw new AuthError("Sign in to see your anonymous artifacts");
  return session;
}

export async function requireOwner(session: Session, guest: (user: string) => Promise<boolean>) {
  if (session.guest || await guest(session.userId)) throw new EditForbiddenError("Guests cannot take ownership");
}

export function destination(value: unknown) {
  return typeof value === "string" && value !== "anonymous" ? value : null;
}

export function requireMembership(active: boolean, member: boolean) {
  if (!active || !member) throw new EditForbiddenError("Both tenants must be active and you must belong to the destination");
}
