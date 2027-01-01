// What a handler of Sites gets and returns. Handlers import this file and never the dispatcher, which imports them.
import type { GrantLimit, siteOperations, SiteOperationName } from "@reslope/contracts/site-operations";
import type { z } from "zod";
import type { Interface } from "@/lib/hosted-sites/ledger";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Caller } from "./caller";

export interface Change {
  /** Whose site it is. Without one it concerns the caller. */
  site?: { id: string; ownerId?: string | null } | null;
  ownerId?: string | null;
  target?: string | null;
  before?: unknown;
  after?: unknown;
  /** Another name than that of the operation, when one request makes several changes. */
  action?: string;
}
export interface Base {
  request: Request;
  now: number;
  via: Interface;
  /** The address of this server, without a slash at the end. */
  base: string;
  requestId: string;
}
export interface Preparation extends Base { caller: Caller | null }
export interface Context extends Preparation {
  q: RbacQuery;
  /** Writes the entry of the log in the same transaction as the change. */
  record(change: Change): Promise<void>;
  notify(userId: string | null | undefined, message: string, siteId?: string | null): Promise<void>;
  /** Counts this change against a limit of the token, for an operation that has one only with some of its inputs. */
  spend(limit: GrantLimit): Promise<void>;
  /** Runs after the change is saved. */
  after(work: () => Promise<unknown>): void;
}
export type Handler<I = never, P = unknown> = {
  /** Everything slow, such as DNS or files. No change is made here. */
  prepare?(context: Preparation, input: I): Promise<P>;
  /** Takes back what `prepare` stored, when the change was not saved. */
  undo?(prepared: P): Promise<void>;
  run(context: Context, input: I, prepared: P): Promise<unknown>;
};
export type InputOf<N extends SiteOperationName> = z.output<Extract<typeof siteOperations[number], { name: N }>["input"]>;
/** Keeps the input of each handler in step with the list of operations. */
export const handle = <N extends SiteOperationName, P = undefined>(_name: N, handler: Handler<InputOf<N>, P>) => handler;
