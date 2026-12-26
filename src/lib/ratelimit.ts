import { AsyncLocalStorage } from "node:async_hooks";
import { rateLimit } from "./config";

const checked = new AsyncLocalStorage<boolean>();
export function withRateLimitChecked<T>(run: () => T): T { return checked.run(true, run); }
export class RateLimitError extends Error {
  readonly statusCode = 429;
  /** `retryAfter`: seconds until this limit lets the next request through, if nobody else uses it up before. */
  constructor(readonly retryAfter: number, message = "Too many requests; please try again later") {
    super(message);
    this.name = "RateLimitError";
  }
}
/** Says in the refusal how long to wait, if `cause` knows it. Every answer with 429 goes through here. */
export function withRetryAfter(response: Response, cause: unknown) {
  const { retryAfter } = Object(cause) as { retryAfter?: number };
  if (response.status === 429 && retryAfter) response.headers.set("retry-after", String(retryAfter));
  return response;
}

// The gateway overwrites x-real-ip and appends its peer to forwarded-for.
export function gatewayPeer({ headers }: Request): string | null {
  return headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",").reverse().find(hop => hop.trim())?.trim() || null;
}
export function clientKey(request: Request): string { return gatewayPeer(request) ?? "unknown"; }

const clients = new Map<string, { time: number; remaining: number }>();
export function __resetRateLimitForTests(): void { clients.clear(); }

/** Takes `places` at once, or none. */
export function checkRateLimit(request: Request, now = Date.now(), key = clientKey(request),
  capacity = rateLimit.burst, perMin = rateLimit.perMin, places = 1): void {
  if (!rateLimit.enabled || (checked.getStore() && clientKey(request) === key)) return;
  const previous = clients.get(key);
  const time = Math.max(previous?.time ?? now, now);
  const available = previous ? Math.min(capacity, previous.remaining + (time - previous.time) * (perMin / 60000)) : capacity;
  if (available < places) {
    if (previous) Object.assign(previous, { remaining: available, time });
    throw new RateLimitError(Math.max(1, Math.ceil((places - available) * 60 / perMin)));
  }
  clients.delete(key);
  clients.set(key, { time, remaining: available - places });
  const limit = rateLimit.maxKeys;
  while (clients.size > limit) clients.delete(clients.keys().next().value!);
}
export function checkUploadRateLimit(request: Request): void {
  checkRateLimit(request, Date.now(), "upload:" + clientKey(request), 12 * rateLimit.burst, 12 * rateLimit.perMin);
}
