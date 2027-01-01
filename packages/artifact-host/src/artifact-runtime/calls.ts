import { dataRuntimeRequest, runtimePublishRequest } from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol, downloadLimits, validateDownload, type AlertRequest, type AlertStatus, type RuntimeAction, type RuntimeCapability, type RuntimeReply, type RuntimeResult, type RuntimeRpcError } from "@reslope/contracts/artifact-data-runtime";
import { commentComposerTargetSchema, type CommentComposerTarget } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { z } from "zod";
import { accessLost, downloadErrors, errors, record, writeError, writeRequest, writeResult, type Fields, type SiteReply, type WriteTarget } from "./messages";
import type { Task, TaskList } from "./tasks";

const alertId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const alertRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("cancel"), id: alertId }),
  z.strictObject({ action: z.literal("schedule"), id: alertId, kind: z.enum(["rest", "group", "reminder"]), at: z.int().positive() }),
]);
const composerRequest = z.strictObject({ target: commentComposerTargetSchema.optional() });
const { writeTimeoutMs, connectorTimeoutMs } = dataRuntimeProtocol;

export type ConfirmRuntimeDownload = (filename: string, size: number, signal: AbortSignal) => Promise<boolean>;
export type SiteRequest = {
  path: string; signal: AbortSignal; body?: string; timeoutMs?: number; write?: { key: string; binding: string };
  /** Discovery needs only the status and headers. */
  headersOnly?: boolean;
  /** Recheck the current version before sending a locally stored operation. */
  current?: boolean;
  /** The failures whose body the caller reads. Any other failure is reported as soon as its headers arrive. */
  explained?: (status: number) => boolean;
};
/** What a call reports to the page, and the refusal that ends the page's access after it. */
type Outcome = { answer?: Extract<RuntimeReply, { id: number }> extends infer Reply ? Omit<Reply, "id"> : never; refused?: SiteReply };

type Calls = {
  offlineChecks?: Set<string>;
  tasks: TaskList;
  site: (request: SiteRequest) => Promise<SiteReply | null>;
  send: (message: RuntimeReply) => void;
  refused: (reply: SiteReply) => void;
  /** The page is still shown and has not lost its access. */
  live: () => boolean;
  showWrite: (targets: WriteTarget[]) => Promise<void>;
  saveBatch?: (key: string, body: string) => Promise<RuntimeRpcError | undefined>;
  staleBinding: (binding: string) => void;
  published: () => void;
  newKey: () => string;
  /** False if the viewer closed the system's own question about it. */
  save: (data: Blob, filename: string) => void | Promise<boolean>;
  /** The signal says that the page no longer waits. */
  commentComposer?: { readonly current: ((target: CommentComposerTarget | undefined, signal: AbortSignal) => boolean | Promise<boolean>) | null };
  alerts?: (input: AlertRequest, signal: AbortSignal) => Promise<AlertStatus | boolean>;
  confirmDownload?: ConfirmRuntimeDownload;
};

/** Everything a page may ask of its reader besides reading data. Each call checks the viewer's access on the server. */
export function pageCalls(host: Calls) {
  const { tasks, site, send } = host;
  let download: Task | undefined;
  const changingAlerts = new Map<string, { id: number; task: Task }>();
  const fail = (id: number, error: RuntimeRpcError) => send({ id, error });

  async function run(id: number, kind: Task["kind"], work: (task: Task) => Promise<Outcome>) {
    if (tasks.full()) { fail(id, errors.limit); return; }
    const task = tasks.start(id, kind);
    const { answer, refused } = await work(task).catch((): Outcome => ({ answer: { error: errors.unavailable } }));
    if (task.signal.aborted) return;
    task.finish();
    if (answer) send({ id, ...answer } as RuntimeReply);
    if (refused) host.refused(refused);
  }

  const ask = (input: RuntimeAction, { signal }: Task, more?: Pick<SiteRequest, "timeoutMs" | "explained">) =>
    site({ path: "/runtime", body: JSON.stringify(input), signal, ...more });

  /** Runs `work` only if the server grants the capability at this moment. */
  async function whenGranted(name: RuntimeCapability, task: Task, work: () => Outcome | Promise<Outcome>): Promise<Outcome> {
    const reply = await ask({ action: "permissions" }, task);
    if (task.signal.aborted || !host.live()) return {};
    if (reply && accessLost(reply)) return { refused: reply };
    const granted = reply?.status === 200 && record(reply.data) && reply.data[name] === "granted";
    return granted ? work() : { answer: { error: name === "downloads" ? downloadErrors.unavailable : errors.unavailable } };
  }

  /** The grants the server reports, less what this view does not offer. */
  function offered(data: Fields) {
    const grants = { ...data };
    if (!host.commentComposer?.current) delete grants.comments;
    if (!host.alerts) delete grants.alerts;
    if (!host.confirmDownload) delete grants.downloads;
    return grants;
  }

  function act(id: number, input: RuntimeAction, name?: RuntimeCapability) {
    const running = input.action === "connector_run";
    void run(id, "runtime", async task => {
      const reply = await ask(input, task, running ? { timeoutMs: connectorTimeoutMs - 1000, explained: () => true } : undefined);
      if (running && reply && reply.status !== 200) {
        const code = record(reply.data) && typeof reply.data.code === "string" ? reply.data.code : "unavailable";
        return { answer: { error: { code: reply.status, message: code, data: { code } } } };
      }
      if (reply && accessLost(reply)) return { refused: reply };
      if (reply?.status !== 200) return { answer: { error: errors.unavailable } };
      if (input.action === "can" && input.operation === "write" && host.offlineChecks && host.offlineChecks.size < 8 && reply.data === true) {
        host.offlineChecks.add(input.path);
      }
      const data = input.action === "permissions" && record(reply.data) ? offered(reply.data) : reply.data;
      return { answer: { result: name ? record(data) && data[name] === "granted" : data as RuntimeResult } };
    });
  }

  return {
    has: (id: number, name: RuntimeCapability) => act(id, { action: "permissions" }, name),

    act(id: number, params: unknown) {
      const input = dataRuntimeRequest.safeParse(params);
      if (input.success) act(id, input.data);
      else fail(id, errors.invalid);
    },

    write(id: number, params: Fields, binding: string | undefined) {
      if (!binding) { fail(id, errors.notGranted); return; }
      if (tasks.full()) { fail(id, errors.limit); return; }
      const write = writeRequest(params);
      if (write.error) { fail(id, write.error); return; }
      const { action, targets, body } = write;
      void run(id, "data", async ({ signal }) => {
        if (action === "batch" && write.operationKey && host.saveBatch) {
          const error = await host.saveBatch(write.operationKey, body);
          return { answer: error ? { error } : { result: true } };
        }
        // The key lets the server recognise the second attempt as the same write.
        const attempt = { path: "/write", body, signal, write: { key: write.operationKey ?? host.newKey(), binding }, explained: (status: number) => status === 403 };
        let reply = await site(attempt);
        if ((!reply || reply.status >= 500) && !signal.aborted) reply = await site(attempt);
        if (signal.aborted) return {};
        const result = writeResult(action, targets, reply);
        if (result === undefined) {
          const error = writeError(reply);
          if (error.data?.refreshBinding) host.staleBinding(binding);
          return { answer: { error }, refused: reply && accessLost(reply) && reply.status !== 403 ? reply : undefined };
        }
        if (result === true || result.acquired) await host.showWrite(targets);
        return { answer: { result } };
      });
    },

    publish(id: number, params: unknown) {
      const input = runtimePublishRequest.safeParse(params);
      if (!input.success) { fail(id, errors.invalid); return; }
      void run(id, "publication", async ({ signal }) => {
        const reply = await site({ path: "/runtime/publish", body: JSON.stringify(input.data), signal, timeoutMs: writeTimeoutMs,
          explained: status => status !== 404 });
        const data = record(reply?.data) ? reply.data : {};
        if (reply?.status === 200 && typeof data.versionId === "string") return { answer: { result: { versionId: data.versionId } } };
        if (!host.live()) return { answer: { error: errors.unavailable } };
        if (reply?.status === 404) return { answer: { error: errors.notWriter } };
        const { code, error } = data;
        if (typeof code !== "string" || typeof error !== "string") return { answer: { error: errors.unavailable } };
        return { answer: { error: { code: -32000, message: error, data: { code } } } };
      }).then(host.published);
    },

    alert(id: number, params: unknown) {
      const { alerts } = host;
      if (!alerts) { fail(id, errors.unavailable); return; }
      const input = alertRequest.safeParse(params);
      if (!input.success) { fail(id, errors.invalid); return; }
      void run(id, "runtime", task => {
        // A slow permission check must never recreate a timer the app just cancelled or replaced.
        if (input.data.action !== "status") {
          const key = input.data.id, earlier = changingAlerts.get(key);
          if (earlier) {
            earlier.task.finish();
            send({ id: earlier.id, result: false });
          }
          changingAlerts.set(key, { id, task });
          task.signal.addEventListener("abort", () => changingAlerts.delete(key), { once: true });
        }
        return whenGranted("alerts", task, async () => ({ answer: { result: await alerts(input.data, task.signal) } }));
      });
    },

    compose(id: number, params: unknown) {
      const input = composerRequest.safeParse(params);
      if (!input.success) { fail(id, errors.invalid); return; }
      const open = host.commentComposer?.current;
      if (!open) { fail(id, errors.unavailable); return; }
      void run(id, "runtime", task => whenGranted("comments", task, async () =>
        host.commentComposer?.current === open && await open(input.data.target, task.signal)
          ? { answer: { result: true } } : { answer: { error: errors.unavailable } }));
    },

    save(id: number, params: unknown) {
      const { confirmDownload } = host;
      if (!confirmDownload) { fail(id, downloadErrors.unavailable); return; }
      if (download && !download.signal.aborted || tasks.full()) { fail(id, downloadErrors.rate_limited); return; }
      const file = validateDownload(params, downloadLimits, canonicalPreviewPath);
      if (typeof file === "string") { fail(id, downloadErrors[file]); return; }
      const { filename, data } = file;
      void run(id, "runtime", task => {
        download = task;
        return whenGranted("downloads", task, async () => {
          if (!await confirmDownload(filename, data.size, task.signal)) return { answer: { error: downloadErrors.declined } };
          if (task.signal.aborted) return {};
          // Access may have ended while the question was open.
          return whenGranted("downloads", task, async () =>
            await host.save(data.slice(0, data.size, "application/octet-stream"), filename) === false
              ? { answer: { error: downloadErrors.declined } } : { answer: { result: { status: "saved" } } });
        });
      });
    },
  };
}
