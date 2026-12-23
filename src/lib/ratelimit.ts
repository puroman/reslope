import { AsyncLocalStorage } from "node:async_hooks";
import { rateLimit } from "./config";

const checked = new AsyncLocalStorage<boolean>();
export function withRateLimitChecked<T>(run: () => T): T { return checked.run(true, run); }
export class RateLimitError extends Error {
  readonly statusCode = 429;
  constructor(message = "Too many requests; please try again later") {
    super(message);
    this.name = "RateLimitError";
  }
}

// The gateway overwrites x-real-ip and appends its peer to forwarded-for.
export function gatewayPeer({ headers }: Request): string | null {
  return headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",").reverse().find(hop => hop.trim())?.trim() || null;
}
export function clientKey(request: Request): string { return gatewayPeer(request) ?? "unknown"; }

const clients = new Map<string, { time: number; remaining: number }>();
export function __resetRateLimitForTests(): void { clients.clear(); }

export function checkRateLimit(request: Request, now = Date.now(), key = clientKey(request),
  capacity = rateLimit.burst, perMin = rateLimit.perMin): void {
  if (!rateLimit.enabled || (checked.getStore() && clientKey(request) === key)) return;
  const previous = clients.get(key);
  const time = Math.max(previous?.time ?? now, now);
  const available = previous ? Math.min(capacity, previous.remaining + (time - previous.time) * (perMin / 60000)) : capacity;
  if (available < 1) {
    if (previous) Object.assign(previous, { remaining: available, time });
    throw new RateLimitError();
  }
  clients.delete(key);
  clients.set(key, { time, remaining: available - 1 });
  const limit = rateLimit.maxKeys;
  while (clients.size > limit) clients.delete(clients.keys().next().value!);
}
export function checkUploadRateLimit(request: Request): void {
  checkRateLimit(request, Date.now(), "upload:" + clientKey(request), 12 * rateLimit.burst, 12 * rateLimit.perMin);
}
