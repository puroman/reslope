import { setTimeout as delay } from "node:timers/promises";
import { ApiError, type DevicePoll, type DeviceStart, type Me, type ReslopeClient } from "./client.js";
import { renewed, type Forgotten } from "./accounts.js";
import type { Session } from "./cli.js";
import { t } from "./i18n.js";
import { CliError, describe, EXIT } from "./outcome.js";

/** Where a person ends tokens in the browser. */
export const tokensPage = (baseUrl: string) => baseUrl + "/account?tab=tokens";

export interface LoginWaitOptions {
  intervalSeconds?: number;
  timeoutSeconds?: number;
  sleep?: (ms: number) => Promise<void>;
  onPoll?: () => void;
  /** What the server says about the new token. The device reply has no account id, and without an email nothing else tells two accounts apart. */
  identify?: (token: string) => Promise<Me>;
  /** Gets the extra powers that are forgotten here because another or an unknown person signed in. */
  gone?: Forgotten[];
  /** The token has to be one that can only read. */
  readOnly?: boolean;
  /** Ends a new token on the server when it cannot be stored here. */
  end?: (token: string) => Promise<boolean>;
}

/** Starts a sign-in, shows its link and opens the browser. */
export type Ask = (c: ReslopeClient, request?: { name: string; scopes?: string[] }) => Promise<DeviceStart>;
export const asking = ({ io, json, out, err }: Session, open: boolean): Ask => async (c, request) => {
  const start = await c.deviceStart(request);
  (json() ? err : out)(start.user_message);
  if (open) await io.openUrl?.(start.verification_url).catch(() => {});
  err("Waiting for you to click Allow…");
  return start;
};

/** Ctrl+C can come when the server has given the token out and it is not stored yet. Then nobody has it, and only the browser can end it. */
export async function interruptible<T>({ err }: Pick<Session, "err">, baseUrl: string, work: () => Promise<T>) {
  const stop = () => {
    err(t("Stopped. If you had approved, a token may exist that nobody has. End it in the browser: {page}", { page: tokensPage(baseUrl) }));
    process.exit(130);
  };
  process.once("SIGINT", stop);
  try { return await work(); }
  finally { process.off("SIGINT", stop); }
}

/** What asks for a token that can only read. An older server would give one with full access, so this stops before the browser opens. */
export async function readRequest(c: ReslopeClient, name: string) {
  if (!(await c.features()).includes("token-read")) throw new CliError(t("{base} cannot give a token that can only read: its version is too old. Nothing was asked for.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
  return { name, scopes: ["read"] };
}
/** `said`: each answer of the server about what the new token may do. */
export function checkReads(...said: (string | undefined)[]) {
  if (said.some(access => access !== "read")) throw new CliError("The server did not give a token that can only read.", EXIT.failed, { code: "other_access" });
}

export const loginStart = (client: ReslopeClient) => client.deviceStart();
/** How many answers in a row may get lost. */
const LOSSES = 5;

/** Waits until a person has approved. The server gives the token out once, so a lost answer may have held it. */
export async function approval(client: ReslopeClient, start: DeviceStart, options: LoginWaitOptions = {}) {
  const expires = Date.now() + 1000 * (options.timeoutSeconds ?? start.expires_in ?? 600);
  const pause = options.sleep ?? delay;
  let lost = 0;
  const gotLost = () => new Error(t("The answers of the server got lost while waiting, so nothing is stored here. If you have approved, a token may exist that nobody has. End it in the browser and run the command again: {page}", { page: tokensPage(client.baseUrl) }));
  const poll = async (): Promise<DevicePoll> => {
    try {
      const reply = await client.devicePoll(start.device_code);
      lost = 0;
      return reply;
    } catch (error) {
      const refused = error instanceof ApiError && error.status < 500;
      if (refused && !lost) throw error;
      if (refused || ++lost > LOSSES) throw gotLost();
      return { status: "pending" };
    }
  };
  let reply = await poll();
  while (reply.status === "pending") {
    if (Date.now() >= expires) throw lost ? gotLost() : new Error(t("Timed out waiting for the authorisation to be approved"));
    options.onPoll?.();
    await pause(1000 * Math.max(1, options.intervalSeconds ?? start.interval ?? 5));
    reply = await poll();
  }
  if (reply.status === "expired") throw new Error(t("The authorisation expired before it was approved; run the command again"));
  return reply;
}

export async function loginWait(client: ReslopeClient, start: DeviceStart, options: LoginWaitOptions = {}) {
  const reply = await approval(client, start, options);
  const email = reply.user?.email;
  const me = await options.identify?.(reply.token).catch(() => undefined);
  const store = async () => {
    if (options.readOnly) checkReads(reply.access, ...me ? [me.token?.access] : []);
    return renewed(client.baseUrl, reply.token, { id: me?.user?.id ?? reply.user?.id, email }, options.gone, options.readOnly);
  };
  const { connection, earlier } = await store().catch(async (error: Error) => {
    throw new CliError(error.message + "\n" + (await options.end?.(reply.token) ? t("The sign-in could not be stored, so the new token was ended.")
      : t("The sign-in could not be stored, and the new token may still work on the server. End it in the browser: {page}", { page: tokensPage(client.baseUrl) })), EXIT.failed, { cause: error, code: describe(error).code, denied: false, next: null });
  });
  return { token: reply.token, email, access: reply.access ?? "full", connection, earlier };
}
