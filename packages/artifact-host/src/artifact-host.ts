import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol, type RuntimeReply } from "@reslope/contracts/artifact-data-runtime";
import { previewAlreadyLoaded } from "@reslope/ui/comments/preview-load";
import { downloadBlobFile } from "@reslope/ui/reader/download";
import { pageCalls, type SiteRequest } from "./artifact-runtime/calls";
import { eventFeed, type FeedEvent } from "./artifact-runtime/feed";
import { freshnessWatch, type FreshnessListener } from "./artifact-runtime/freshness";
import { accessLost, capabilityRequest, downloadErrors, errors, onlyFields, openEnvelope, readRequest, record, requestId, retryDelay, sealEnvelope, type Fields, type SiteReply } from "./artifact-runtime/messages";
import { dataReads } from "./artifact-runtime/reads";
import { taskList, type Task } from "./artifact-runtime/tasks";

const { maxSubscriptions, timeoutMs, pollMs, readerReady, dbDisabledHeader } = dataRuntimeProtocol;
const refreshWindowMs = 250;

/** `account` is the signed-in person that the view was opened for, or null for a visitor. The server then answers for them or refuses, whoever is signed in by now. */
type Scope = { binding: string; slug: string; versionId: string; shareToken?: string; account?: string | null } &
  Pick<Parameters<typeof pageCalls>[0], "commentComposer" | "confirmDownload"> & Partial<Pick<Parameters<typeof pageCalls>[0], "save">>;
type Channel = { id: string; port: MessagePort; granted: boolean; writeBinding?: string; lastUse: number };

/** Sends requests to one site's data routes, always with the version and link this reader was opened with. */
function siteRequests({ slug, versionId, shareToken, account }: Scope, request: typeof fetch) {
  const url = (path: string) => `/api/v1/artifacts/${encodeURIComponent(slug)}${path}?${new URLSearchParams({ version_id: versionId })}`;
  const options = { credentials: "same-origin", cache: "no-store", redirect: "error" } as const;
  const headers = (entries: Record<string, string>) => new Headers({ ...entries, ...(shareToken && { "x-artifact-share": shareToken }), ...(account !== undefined && { "reslope-account": account ?? "visitor" }) });
  const describe = ({ status, headers }: Response): SiteReply => ({
    status, dbDisabled: headers.has(dbDisabledHeader), retryDelay: retryDelay(headers.get("retry-after"), Date.now()),
    writeBinding: headers.get(dataPageWriteHeader),
  });
  return {
    async data({ path, body, write, signal, timeoutMs: timeout = timeoutMs, headersOnly, explained }: SiteRequest): Promise<SiteReply | null> {
      const controller = new AbortController();
      const stop = () => controller.abort();
      const timer = setTimeout(stop, timeout);
      signal.addEventListener("abort", stop, { once: true });
      try {
        const response = await request(url("/data" + path), {
          ...options, method: body === undefined ? "GET" : "POST", body, signal: controller.signal,
          headers: headers({ "content-type": "application/json", ...(write && { [dataPageWriteHeader]: write.binding, "idempotency-key": write.key }) }),
        });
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
  const calls = pageCalls({
    ...scope, tasks, site: site.data, send, refused, showWrite: reads.showWrite, save: scope.save ?? downloadBlobFile,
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
    channel?.port.close();
    channel = undefined;
    for (const [, task] of tasks.entries()) task.finish();
  }

  function end() {
    send({ method: "runtime.invalidate" });
    close();
  }

  function withdrawGrant() {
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
      send({ id, result: bound.writeBinding ? { write: true } : true });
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
    else if (method === "runtime.call") calls.act(id, params);
    else if (method === "artifact.publish") calls.publish(id, params);
    else if (method === "comments.openComposer") calls.compose(id, params);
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
    void freshness.check();
  }

  function stopWatching() {
    freshness.stop();
    if (!reads.size()) rest();
  }

  window.addEventListener("message", onWindow);
  document.addEventListener("visibilitychange", onVisibility);
  frame.addEventListener("load", announce);
  if (previewAlreadyLoaded(frame)) announce();
  return {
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
      window.removeEventListener("message", onWindow);
    },
  };
}
