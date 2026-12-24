import { setTimeout as delay } from "node:timers/promises";
import type { DeviceStart, ReslopeClient } from "./client.js";
import { signedIn } from "./accounts.js";
import { t } from "./i18n.js";

export interface LoginWaitOptions {
  intervalSeconds?: number;
  timeoutSeconds?: number;
  sleep?: (ms: number) => Promise<void>;
  onPoll?: () => void;
  /** The account's id. The device reply has none, and without an email nothing else tells two accounts apart. */
  identify?: (token: string) => Promise<string | undefined>;
}

export const loginStart = (client: ReslopeClient) => client.deviceStart();

export async function loginWait(client: ReslopeClient, start: DeviceStart, options: LoginWaitOptions = {}) {
  const expires = Date.now() + 1000 * (options.timeoutSeconds ?? start.expires_in ?? 600);
  const pause = options.sleep ?? delay;
  let reply = await client.devicePoll(start.device_code);
  while (reply.status === "pending") {
    if (Date.now() >= expires) throw new Error(t("Timed out waiting for the authorisation to be approved"));
    options.onPoll?.();
    await pause(1000 * Math.max(1, options.intervalSeconds ?? start.interval ?? 5));
    reply = await client.devicePoll(start.device_code);
  }
  if (reply.status === "expired") throw new Error(t("The authorisation expired before it was approved; run login again"));
  const email = reply.user?.email;
  const id = await options.identify?.(reply.token).catch(() => undefined);
  const connection = await signedIn(client.baseUrl, reply.token, { id: id ?? reply.user?.id, email });
  return { token: reply.token, email, connection };
}
