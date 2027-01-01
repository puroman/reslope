import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol, type RuntimeReply } from "@reslope/contracts/artifact-data-runtime";
import { previewAlreadyLoaded } from "@reslope/ui/comments/preview-load";
import { downloadBlobFile } from "@reslope/ui/reader/download";
import { localSaves, type SaveProtection, type SaveState } from "./local-saves";
import { pageCalls, type SiteRequest } from "./artifact-runtime/calls";
import { eventFeed, type FeedEvent } from "./artifact-runtime/feed";
import { freshnessWatch, type FreshnessListener } from "./artifact-runtime/freshness";
import { accessLost, capabilityRequest, downloadErrors, errors, onlyFields, openEnvelope, readRequest, record, requestId, retryDelay, sealEnvelope, type Fields, type SiteReply } from "./artifact-runtime/messages";
import { dataReads } from "./artifact-runtime/reads";
import { taskList, type Task } from "./artifact-runtime/tasks";

export { removeProtectedSaves, type SaveProtection, type SaveState } from "./local-saves";

const { maxSubscriptions, timeoutMs, pollMs, readerReady, dbDisabledHeader } = dataRuntimeProtocol;
const refreshWindowMs = 250;

/** `account` is the signed-in person that the view was opened for, or null for a visitor. The server then answers for them or refuses, whoever is signed in by now. */
type Scope = {
  offlineChecks?: Set<string>;
  requestShare?: (path: string, signal: AbortSignal) => Promise<boolean>;
  local?: { protection?: SaveProtection; offline?: boolean; siteId: string; basePath: string; changed: (state: SaveState | undefined) => void };
  onSaved?: () => void;
  binding: string; slug: string; versionId: string; shareToken?: string; account?: string | null;
} &
  Pick<Parameters<typeof pageCalls>[0], "alerts" | "commentComposer" | "confirmDownload"> & Partial<Pick<Parameters<typeof pageCalls>[0], "save">>;
type Channel = { id: string; port: MessagePort; granted: boolean; writeBinding?: string; lastUse: number };

/** Sends requests to one site's data routes, with a current-version check before replaying a queued write. */
function siteRequests({ slug, versionId, shareToken, account, local }: Scope, request: typeof fetch) {
  const url = (path: string, current = false) => `/api/v1/artifacts/${encodeURIComponent(slug)}${path}` +
    (current ? "" : "?" + new URLSearchParams({ version_id: versionId }));
  const options = { credentials: "same-origin", cache: "no-store", redirect: "error" } as const;
  const headers = (entries: Record<string, string>) => new Headers({ ...entries, ...(shareToken && { "x-artifact-share": shareToken }), ...(account !== undefined && { "reslope-account": account ?? "visitor" }) });
  const describe = ({ status, headers }: Response): SiteReply => ({
    status, dbDisabled: headers.has(dbDisabledHeader), retryDelay: retryDelay(headers.get("retry-after"), Date.now()),
    writeBinding: headers.get(dataPageWriteHeader),
  });
  return {
    async data({ path, body, write, current, signal, timeoutMs: timeout = timeoutMs, headersOnly, explained }: SiteRequest): Promise<SiteReply | null> {
      const controller = new AbortController();
      const stop = () => controller.abort();
      const timer = setTimeout(stop, timeout);
      signal.addEventListener("abort", stop, { once: true });
      try {
        const response = await request(url("/data" + path, current), {
          ...options, method: body === undefined ? "GET" : "POST", body, signal: controller.signal,
          headers: headers({ "content-type": "application/json", ...(write && { [dataPageWriteHeader]: write.binding, "idempotency-key": write.key }) }),
        });
        if (local?.protection && !local.offline && response.ok && response.headers.get("reslope-account") !== account) {
          void response.body?.cancel().catch(() => {});
          return null;
        }
        const reply = describe(response);
        if (response.ok ? !headersOnly : explained?.(reply.status)) {
          const data = response.json();
          return { ...reply, data: await (response.ok ? data : data.catch(() => null)) };
        }
        void response.body?.cancel().catch(() => {});
        return reply;
      } catch { return null; }
      finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    },
    async events(signal: AbortSignal) {
      const response = await request(url("/events"), { ...options, headers: headers({ accept: "text/event-stream" }), signal });
      const events = response.ok && response.headers.get("content-type")?.startsWith("text/event-stream")
        ? response.body?.pipeThrough(new TextDecoderStream()) : undefined;
      if (!events) void response.body?.cancel().catch(() => {});
      return { ...describe(response), events };
    },
  };
}

/** Answers the artifact in this frame. The frame never chooses the site, the version or the access it is answered with. */
export function bindArtifactHost(frame: HTMLIFrameElement, scope: Scope, request: typeof fetch) {
  const site = siteRequests(scope, request);
  const tasks = taskList(2 * maxSubscriptions);
  let channel: Channel | undefined;
  let lastChannel: string | undefined;
  let ready = false;
  let discovering: Task | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let soon: ReturnType<typeof setTimeout> | undefined;

  function send(message: RuntimeReply) {
    if (channel && frame.isConnected) channel.port.postMessage(sealEnvelope(channel.id, message));
  }

  const freshness = freshnessWatch(signal => site.data({ path: "/freshness", signal }), () => document.hidden, () => feed.start());
  const reads = dataReads({
    load: (body, signal) => site.data({ path: "/read", body, signal }), send, refused,
    idle: () => { if (!freshness.watched()) rest(); },
  });
  const feed = eventFeed({
    open: site.events, wanted: () => !document.hidden && (reads.size() > 0 || freshness.available()), receive: onFeed,
    refused: reply => { if (accessLost(reply)) refused(reply); }, lost: refresh,
  });
  const showWrite: typeof reads.showWrite = targets => {
    if (ready && frame.isConnected) scope.onSaved?.();
    return reads.showWrite(targets);
  };
  const local = scope.account && !scope.shareToken ? scope.local : undefined;
  let saves: ReturnType<typeof localSaves> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function resume() {
    if (ready && frame.isConnected && !document.hidden) void saves?.resume().catch(() => {});
  }

  function stopSaves() {
    clearTimeout(retryTimer);
    saves?.dispose();
    saves = undefined;
  }

  function startSaves() {
    if (!local || !scope.account || !channel?.writeBinding) return;
    if (!saves) {
      try {
        saves = localSaves({ account: scope.account, siteId: local.siteId, basePath: local.basePath, versionId: scope.versionId }, {
          storage: window.indexedDB, protection: local.protection, site: site.data, showWrite, binding: () => local.offline ? undefined : channel?.writeBinding,
          changed(state) {
            clearTimeout(retryTimer);
            if (state === "pending") retryTimer = setTimeout(resume, pollMs);
            local!.changed(state);
          },
        });
      } catch { return; } // Browser storage can be disabled.
    }
    resume();
  }

  const calls = pageCalls({
    ...scope, alerts: scope.account && !scope.shareToken ? scope.alerts : undefined,
    tasks, site: site.data, send, refused, showWrite, save: scope.save ?? downloadBlobFile,
    saveBatch: local ? async (key, body) => {
      if (!saves) return errors.unavailable;
      try { return await saves.write(key, body); }
      catch (error) { return error === errors.quota ? errors.quota : errors.unavailable; }
    } : undefined,
    live: () => ready && frame.isConnected,
    staleBinding: binding => { if (channel?.writeBinding === binding) channel.writeBinding = undefined; },
    published: () => { if (!frame.isConnected) close(); else if (!ready && !tasks.entries().length) end(); },
    newKey: () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join(""),
  });

  function rest() {
    clearTimeout(poll);
    clearTimeout(soon);
    soon = undefined;
    feed.reset();
  }

  function refresh() {
    clearTimeout(poll);
    clearTimeout(soon);
    soon = undefined;
    if (!reads.size() && !freshness.watched()) return;
    void freshness.check();
    poll = setTimeout(refresh, pollMs);
    reads.refresh();
  }

  function close() {
    stopSaves();
    channel?.port.close();
    channel = undefined;
    for (const [, task] of tasks.entries()) task.finish();
  }

  function end() {
    send({ method: "runtime.invalidate" });
    close();
  }

  function withdrawGrant() {
    stopSaves();
    if (!channel) return;
    channel.granted = false;
    channel.writeBinding = undefined;
  }

  /** The view lost its access. Only a publication already on its way may still report back. */
  function invalidate() {
    if (!ready) return;
    ready = false;
    const publicationIds: number[] = [];
    for (const [id, task] of tasks.entries()) {
      if (task.kind === "publication") publicationIds.push(id);
      else task.finish();
    }
    if (!channel || !publicationIds.length) { end(); return; }
    withdrawGrant();
    send({ method: "runtime.retire", params: { publicationIds } });
  }

  function discardCalls() {
    for (const [id, task] of tasks.entries()) if (task.kind === "runtime") {
      send({ id, error: errors.unavailable });
      task.finish();
    }
  }

  function invalidateData() {
    if (!channel) return;
    discardCalls();
    withdrawGrant();
    send({ method: "db.invalidate" });
    for (const [, task] of tasks.entries()) if (task.kind === "data") task.finish();
  }

  function refused(reply: SiteReply) {
    if (reply.dbDisabled) invalidateData();
    else invalidate();
  }

  function onFeed(event: FeedEvent) {
    if (event === "hello") { refresh(); return; }
    if (event !== "data") freshness.withdraw(event !== "policy");
    if (event === "revoke") invalidate();
    else if (event === "disabled") invalidateData();
    else {
      if (event === "policy") discardCalls();
      soon ??= setTimeout(refresh, refreshWindowMs);
    }
  }

  async function discover(id: number, bound: Channel) {
    discovering?.finish();
    const task = discovering = tasks.start(id, "data");
    const reply = await site.data({ path: "", signal: task.signal, headersOnly: true });
    if (task.signal.aborted) return;
    task.finish();
    if (reply?.status === 200) {
      bound.granted = true;
      bound.writeBinding = reply.writeBinding ?? undefined;
      if (bound.writeBinding) startSaves();
      else stopSaves();
      send({ id, result: bound.writeBinding ? { write: true, ...(local?.offline && { offline: true }) } : true });
    } else if (reply && accessLost(reply)) {
      withdrawGrant();
      send({ id, result: reply.dbDisabled ? null : false });
    } else send({ id, error: reply?.status === 429 ? errors.limit : errors.unavailable });
  }

  function introduce(bound: Channel, rpc: Fields) {
    const wanted = capabilityRequest(rpc, scope.binding);
    if (!wanted || wanted.id <= bound.lastUse || tasks.has(wanted.id)) return;
    bound.lastUse = wanted.id;
    if (wanted.name === "db") void discover(wanted.id, bound);
    else calls.has(wanted.id, wanted.name);
  }

  function onPort(bound: Channel, event: MessageEvent<unknown>) {
    if (!ready || !frame.isConnected || !event.isTrusted || event.ports.length || channel !== bound) return;
    const message = openEnvelope(event.data);
    if (message?.channelId !== bound.id) return;
    const { rpc, rpc: { id, method, params } } = message;
    if (method === "runtime.use") { introduce(bound, rpc); return; }
    if (!requestId(id) || tasks.has(id) || typeof method !== "string") return;
    if (method === "db.write") { if (record(params)) calls.write(id, params, bound.writeBinding); }
    else if (method === "db.requestShare") {
      if (!bound.writeBinding || scope.shareToken || !scope.requestShare) { send({ id, result: false }); return; }
      if (tasks.full()) { send({ id, error: errors.limit }); return; }
      if (!record(params) || !onlyFields(params, ["path"]) || typeof params.path !== "string" ||
          !readRequest({ action: "get", path: params.path })) { send({ id, error: errors.invalid }); return; }
      const task = tasks.start(id, "data");
      void scope.requestShare(params.path, task.signal).then(result => {
        if (!task.signal.aborted) { send({ id, result }); reads.refresh(); }
      }, () => {
        if (!task.signal.aborted) send({ id, error: errors.unavailable });
      }).finally(task.finish);
    } else if (method === "db.local") {
      if (!bound.writeBinding || !saves) { send({ id, error: errors.notGranted }); return; }
      if (tasks.full()) { send({ id, error: errors.limit }); return; }
      if (!record(params)) { send({ id, error: errors.invalid }); return; }
      const task = tasks.start(id, "data");
      void saves.call(params).then(local => {
        if (!task.signal.aborted) send({ id, result: { local } });
      }, error => {
        if (!task.signal.aborted) send({ id, error: error === errors.invalid || error === errors.quota ? error : errors.unavailable });
      }).finally(task.finish);
    } else if (method === "runtime.call") calls.act(id, params);
    else if (method === "artifact.publish") calls.publish(id, params);
    else if (method === "comments.openComposer") calls.compose(id, params);
    else if (method === "alerts.call") calls.alert(id, params);
    else if (method === "downloads.save") calls.save(id, params);
    else if (method.startsWith("downloads.")) send({ id, error: downloadErrors.request_unknown });
  }

  function read(bound: Channel, id: number, params: Fields, subscribe: boolean) {
    if (!bound.granted) { send({ id, error: errors.unavailable }); return; }
    if (tasks.full() || subscribe && reads.size() >= maxSubscriptions) { send({ id, error: errors.limit }); return; }
    const input = readRequest(params);
    if (!input) { send({ id, error: errors.invalid }); return; }
    const task = tasks.start(id, "data");
    if (!subscribe) { reads.get(id, input, task); return; }
    reads.subscribe(id, input, task);
    if (reads.size() > 1) return;
    if (!freshness.watched()) poll = setTimeout(refresh, pollMs);
    feed.start();
  }

  function onWindow(event: MessageEvent<unknown>) {
    if (!frame.isConnected || !event.isTrusted || event.source !== frame.contentWindow || event.origin !== "null") return;
    const message = openEnvelope(event.data);
    if (!message) return;
    const { channelId, rpc, rpc: { id, method, params } } = message;
    if (ready && method === "runtime.use") {
      if (channel || channelId === lastChannel || event.ports.length !== 1 || !capabilityRequest(rpc, scope.binding)) return;
      const bound: Channel = channel = { id: channelId, port: event.ports[0], granted: false, lastUse: 0 };
      lastChannel = channelId;
      bound.port.onmessage = message => onPort(bound, message);
      introduce(bound, rpc);
      return;
    }
    if (channel?.id !== channelId || event.ports.length) return;
    if (method === "runtime.close" && !Object.hasOwn(rpc, "id") && !Object.hasOwn(rpc, "params")) {
      close();
      ready = false;
    } else if (ready && record(params)) {
      if (method === "db.unsubscribe" && !Object.hasOwn(rpc, "id") && onlyFields(params, ["subscriptionId"])) {
        if (requestId(params.subscriptionId)) reads.unsubscribe(params.subscriptionId);
      } else if ((method === "db.get" || method === "db.subscribe") && requestId(id) && !tasks.has(id)) {
        read(channel, id, params, method === "db.subscribe");
      }
    }
  }

  function announce() {
    close();
    ready = true;
    frame.contentWindow?.postMessage(readerReady, "*");
  }

  function onVisibility() {
    if (document.hidden) { feed.stop(); return; }
    feed.start();
    resume();
    void freshness.check();
  }

  function stopWatching() {
    freshness.stop();
    if (!reads.size()) rest();
  }

  if (local) window.addEventListener("online", resume);
  window.addEventListener("message", onWindow);
  document.addEventListener("visibilitychange", onVisibility);
  frame.addEventListener("load", announce);
  if (previewAlreadyLoaded(frame)) announce();
  return {
    async retrySaves() {
      if (saves && channel?.writeBinding) await saves.retry();
    },
    async downloadConflicts() {
      const active = saves;
      if (!active || !channel?.writeBinding) return false;
      const edits = await active.conflicts();
      if (!edits.length || active !== saves || !channel?.writeBinding) return false;
      downloadBlobFile(new Blob([JSON.stringify(edits, null, 2)], { type: "application/octet-stream" }), "local-edits.json");
      return true;
    },
    watchFreshness(listener: FreshnessListener) {
      freshness.watch(listener);
      refresh();
      return stopWatching;
    },
    dispose() {
      stopWatching();
      close();
      frame.removeEventListener("load", announce);
      document.removeEventListener("visibilitychange", onVisibility);
      if (local) window.removeEventListener("online", resume);
      window.removeEventListener("message", onWindow);
    },
  };
}
