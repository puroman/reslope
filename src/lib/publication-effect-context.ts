import { AsyncLocalStorage } from "node:async_hooks";
import type { RbacQuery } from "@/lib/rbac-store";

export type PublicationEffect = {
  implicitPreview?: boolean;
  check(q: RbacQuery, currentVersionId: string): Promise<void>;
  record(q: RbacQuery, result: Record<string, unknown>): Promise<void>;
};
export const publicationEffect = new AsyncLocalStorage<PublicationEffect>();
