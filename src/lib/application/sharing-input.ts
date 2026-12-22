import { sharingAudiences } from "@reslope/contracts/sharing-policy";
import { z } from "zod";
import { AuthError, EditForbiddenError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacTransaction } from "@/lib/db";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import type { RbacQuery } from "@/lib/rbac-store";
import { csrfSafe, resolveSession } from "@/lib/session";
import type { Session } from "@/lib/types";

export const sharingPolicySchema = z.object({ audience: z.enum(sharingAudiences), comments: z.boolean() }).strict();
/** For anything several artifacts follow. A passcode belongs to one artifact. */
export const followedPolicySchema = sharingPolicySchema.refine(({ audience }) => audience !== "passcode", "Passcodes are configured per artifact");

export async function sharingSession(request: Request): Promise<Session> {
  const session = await resolveSession(request);
  if (!session) throw new AuthError("Please sign in first");
  return session;
}

/** Runs a change to a person's own sharing in one transaction, once their credential may write and is still valid. */
export async function commitSharing<T>(request: Request, work: (q: RbacQuery, session: Session) => Promise<T>): Promise<T> {
  const session = await sharingSession(request);
  if (!csrfSafe(request) || (session.scopes && !session.scopes.includes(SCOPE_WRITE)))
    throw new EditForbiddenError("Sharing changes require a same-origin write credential");
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    return work(q, session);
  });
}
