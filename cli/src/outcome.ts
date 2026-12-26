/** The one rule for how a command ends: its exit code, and the error that --json prints. cli/README.md has the table. */
import { AccountError } from "./accounts.js";
import { ApiError, NOT_ADMITTED } from "./client.js";
import { AddressError } from "./config.js";
import { t } from "./i18n.js";

/** Only `admin diff` and `versions diff` end with `differences`. It is a result, so it prints no error. */
export const EXIT = { failed: 1, usage: 2, signIn: 3, changed: 4, partly: 5, differences: 6 } as const;

export const notAdmitted = () => t("The server does not admit the account of this token. Signing in again with this account does not help: ask an administrator of the server.");

interface Detail {
  code?: string;
  /** A command that continues from here. Null if there is none, not even signing in. */
  next?: string | null;
  /** What went wrong underneath. It gives the exit code, and the text if there is no message. */
  cause?: unknown;
  /** The server may have refused because of the token. */
  denied?: boolean;
  /** Standard output has already told a person, so only --json repeats it. */
  told?: boolean;
}
export class CliError extends Error {
  override name = "CliError";
  constructor(message: string, readonly exitCode?: number, readonly detail: Detail = {}) { super(t(message), { cause: detail.cause }); }
}
export function usage(message: string): never { throw new CliError(message, EXIT.usage); }
/** For what a person typed or wrote into a file. */
export function input<T>(parse: () => T) {
  try { return parse(); } catch (error) { return usage((error as Error).message); }
}

/** The server's words when nobody with this access may write shared data. Some answers have only them, with status 400. */
export const NO_DATA_WRITE = "Data write is not allowed.";
/** `barred`: this caller may not do it, whatever the reason. */
export interface Failure { exit: number; code: string; message: string; next?: string | null; denied: boolean; barred: boolean; told: boolean }

const ownCodes: Record<number, string> = {
  [EXIT.failed]: "failed", [EXIT.usage]: "usage", [EXIT.signIn]: "sign_in_required", [EXIT.changed]: "conflict", [EXIT.partly]: "partly_done", [EXIT.differences]: "differences",
};
const statusCodes: Record<number, string> = { 401: "sign_in_required", 403: "forbidden", 404: "not_found", 409: "conflict", 429: "rate_limited" };
/** The server answers 409, but nothing changed meanwhile: a connector did not start, or the same publication still runs. */
const unchanged = ["needs_key", "needs_approval", "stopped", "busy", "not_due", "budget_paused", "operation_in_progress"];

/** The server's answer, also when the error that arrived was built around it. */
export function answer(error: unknown): ApiError | undefined {
  for (let current = error; current instanceof Error; current = current.cause) if (current instanceof ApiError) return current;
}

/** What to change in the call, when the server says so. */
export function advice(error: unknown) {
  const body = answer(error)?.body;
  if (body && typeof body === "object" && "hint" in body && typeof body.hint === "string") return body.hint;
}

function statusExit(error: ApiError) {
  const { status, code } = error;
  if (status === 401 || code === "insufficient_scope") return EXIT.signIn;
  if (status === 409) return code !== undefined && unchanged.includes(code) ? EXIT.failed : EXIT.changed;
  return status === 400 && advice(error) !== undefined ? EXIT.usage : EXIT.failed;
}

function text(error: unknown): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : String(error);
  const { status, code, message, currentDataVersion, currentVersionId } = error;
  if (code === "idempotency_conflict") return t("error {status}: the server knows this publication key already, with other files or options, or from an upload that was cancelled. This attempt published nothing. If you gave the key, look with reslope uploads operation KEY. To publish this, choose a new --operation-key", { status });
  if (code === NOT_ADMITTED) return t("error {status}: {message}{hint}", { status, message, hint: "\n" + notAdmitted() });
  let hint = "";
  if (currentDataVersion !== undefined) hint = t(" (current document version {n})", { n: currentDataVersion });
  else if (currentVersionId) hint = t(" (current version {id} — export again and retry)", { id: currentVersionId });
  return t("error {status}: {message}{hint}", { status, message, hint });
}

export function describe(error: unknown): Failure {
  const api = answer(error), own = error instanceof CliError ? error : undefined, detail: Detail = own?.detail ?? {};
  const connection = error instanceof AccountError;
  // What names the token, or what it may do, is certain. Any other can also mean that the token has no personal account.
  const unwritable = (api?.body as { error?: unknown } | null | undefined)?.error === NO_DATA_WRITE;
  const doubtful = api !== undefined && api.code !== "insufficient_scope" && (unwritable || [403, 404].includes(api.status) || api.status === 401 && !api.code?.startsWith("token_"));
  const exit = own?.exitCode ?? (connection || error instanceof AddressError ? EXIT.usage : api ? statusExit(api) : EXIT.failed);
  const code = detail.code ?? (connection ? "connection" : exit === EXIT.partly || !api ? ownCodes[exit] : api.code ?? statusCodes[api.status] ?? ownCodes[exit]);
  const denied = exit !== EXIT.partly && (detail.denied ?? doubtful);
  return {
    exit, code, message: own && !own.message && detail.cause ? text(detail.cause) : text(error),
    next: detail.next === undefined && connection ? "reslope accounts" : detail.next,
    // For a change, the server names a token that can only read. So its own "forbidden" is about something that the command read.
    denied, barred: denied && (unwritable || code === "not_granted" || ["forbidden", "not_deletable"].includes(detail.code ?? "")),
    told: detail.told ?? false,
  };
}
