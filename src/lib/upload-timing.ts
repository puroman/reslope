import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

type Totals = Record<string, number>;
interface Trace { ms: Totals; calls: Totals; bytes: number }

const tracing = new AsyncLocalStorage<{ trace: Trace; running: ReadonlySet<string> }>();
const newTrace = (): Trace => ({ ms: {}, calls: {}, bytes: 0 });
const now = () => performance.now();

function add(kind: "ms" | "calls", name: string, value: number) {
  const totals = tracing.getStore()?.trace[kind];
  if (totals && Number.isFinite(value)) totals[name] = (totals[name] ?? 0) + value;
}
export const uploadMetric = (name: string, ms: number) => add("ms", name, ms);
export const uploadCount = (name: string, calls: number) => add("calls", name, calls);
export function uploadBytes(bytes: number) {
  const active = tracing.getStore();
  if (active) active.trace.bytes = bytes;
}

/** A stage inside a stage of the same name is not counted twice. */
export async function timeUpload<T>(name: string, work: () => Promise<T>): Promise<T> {
  const active = tracing.getStore();
  if (!active || active.running.has(name)) return work();
  const started = now();
  uploadCount(name, 1);
  try {
    return await tracing.run({ trace: active.trace, running: new Set(active.running).add(name) }, work);
  } finally {
    uploadMetric(name, now() - started);
  }
}

export function traceUploadStore<T extends object>(store: T): T {
  return new Proxy(store, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key);
      if (typeof member !== "function") return member;
      return (...args: unknown[]) => {
        const call = () => Reflect.apply(member, target, args);
        return tracing.getStore() ? timeUpload("db", call) : call();
      };
    },
  });
}

const rounded = (totals: Totals) => Object.fromEntries(Object.entries(totals).map(([name, value]) => [name, Math.round(value)]));
const only = (pattern: RegExp, value: string | null) => value !== null && pattern.test(value) ? value : undefined;

/** The log line holds no caller input that was not checked first. */
export function traceUpload(request: Request, versionId: string, work: () => Promise<Response>): Promise<Response> {
  const requestId = randomUUID(), startedAt = new Date().toISOString(), started = now(), trace = newTrace();
  const index = only(/^\d{1,8}$/, new URL(request.url).searchParams.get("index"));
  return tracing.run({ trace, running: new Set() }, async () => {
    let status = 500;
    try {
      const response = await work();
      status = response.status;
      const timings = Object.entries({ ...trace.ms, app: now() - started }).map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`);
      response.headers.set("x-upload-request-id", requestId);
      response.headers.set("server-timing", timings.join(", "));
      return response;
    } finally {
      console.info("[upload-timing]", JSON.stringify({
        requestId, startedAt, versionId: only(/^[\w-]{1,100}$/, versionId), index: index === undefined ? null : Number(index), status,
        bytes: trace.bytes, cfRay: only(/^[\w-]{1,80}$/, request.headers.get("cf-ray")),
        totalMs: Math.round(now() - started), timingsMs: rounded(trace.ms), calls: trace.calls,
      }));
    }
  });
}

/** Logs a feed response that took at least `threshold` milliseconds. Zero turns this off. */
export function traceFeed(threshold: number, work: (mark: (stage: string) => void) => Promise<Response>): Promise<Response> {
  if (!threshold) return work(() => {});
  const trace = newTrace(), stagesMs: Totals = {}, started = now();
  let previous = started;
  return tracing.run({ trace, running: new Set() }, async () => {
    const response = await work(stage => {
      const reached = now();
      stagesMs[stage] = Math.round(reached - previous);
      previous = reached;
    });
    const durationMs = Math.round(now() - started);
    if (durationMs >= threshold) console.info("[performance]", JSON.stringify({
      operation: "feed.response", status: response.status, durationMs, stagesMs, bunSqlQueries: trace.calls.bunSql,
      dbCalls: trace.calls.db ?? 0, rbacQueries: trace.calls.rbac ?? 0,
      rbacPoolWaitMs: Math.round(trace.ms.db_pool ?? 0), rbacQueryMs: Math.round(trace.ms.db_query ?? 0),
    }));
    return response;
  });
}
