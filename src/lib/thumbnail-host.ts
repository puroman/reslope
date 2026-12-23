import { dataRuntimeProtocol, type RuntimeEnvelope, type RuntimeReply, type RuntimeRequest } from "@reslope/contracts/artifact-data-runtime";

/** Runs in Gotenberg's trusted top-level page. The sandboxed artifact keeps the normal SDK. */
function installThumbnailHost(source: string, binding: string, protocol: typeof dataRuntimeProtocol) {
  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-scripts");
  frame.title = "Thumbnail capture";
  let port: MessagePort | undefined;
  let channelId: string | undefined;

  function reset() {
    port?.close();
    port = undefined;
    channelId = undefined;
  }

  async function handle(message: RuntimeEnvelope<RuntimeRequest>, target: MessagePort) {
    if (message?.protocol !== protocol.protocol || message.schemaVersion !== protocol.schemaVersion ||
        message.channelId !== channelId || message.rpc?.jsonrpc !== "2.0") return;
    const { rpc } = message;
    if (rpc.method === "runtime.close") {
      reset();
      return;
    }
    if (!("id" in rpc) || !Number.isSafeInteger(rpc.id) || rpc.id < 1) return;

    const id = rpc.id;
    function reply(response: Pick<Extract<RuntimeReply, { id: number }>, "result" | "error">) {
      if (target === port) target.postMessage({
        protocol: protocol.protocol, schemaVersion: protocol.schemaVersion, channelId,
        rpc: { jsonrpc: "2.0", id, ...response },
      });
    }

    if (rpc.method === "runtime.use" && rpc.params?.readerBinding === binding) {
      reply({ result: rpc.params.name === "db" });
    } else if (rpc.method === "db.get" || rpc.method === "db.subscribe") {
      try {
        const response = await fetch(location.pathname, {
          method: "POST", credentials: "omit", headers: { "content-type": "application/json" },
          body: JSON.stringify(rpc.params), signal: AbortSignal.timeout(protocol.timeoutMs),
        });
        const body = await response.json();
        if (response.ok) reply({ result: body });
        else reply({ error: { code: -32000, message: "Data read failed.", data: { code: body.code ?? "unavailable" } } });
      } catch {
        reply({ error: { code: -32000, message: "Data read failed." } });
      }
    } else {
      reply({ error: { code: -32000, message: "Capability unavailable.", data: { code: "not_granted" } } });
    }
  }

  addEventListener("message", (event: MessageEvent<RuntimeEnvelope<RuntimeRequest> | "artifact-thumbnail-framed">) => {
    if (!event.isTrusted || event.source !== frame.contentWindow || event.origin !== "null") return;
    const message = event.data;
    if (message === "artifact-thumbnail-framed") {
      (window as Window & { __artifactFramed?: boolean }).__artifactFramed = true;
      return;
    }
    if (message?.protocol !== protocol.protocol || message.schemaVersion !== protocol.schemaVersion ||
        typeof message.channelId !== "string" || !/^[a-f0-9]{32}$/.test(message.channelId)) return;
    if (!port && message.rpc?.method === "runtime.use" && message.rpc.params?.readerBinding === binding &&
        event.ports.length === 1) {
      channelId = message.channelId;
      const target = port = event.ports[0];
      target.onmessage = event => {
        if (event.isTrusted) void handle(event.data, target);
      };
    }
    if (port) void handle(message, port);
  });
  frame.addEventListener("load", () => {
    reset();
    frame.contentWindow?.postMessage(protocol.readerReady, "*");
  });
  frame.src = source;
  document.body.append(frame);
}

export function thumbnailHostHtml(source: string, binding: string, nonce: string): string {
  const args = JSON.stringify([source, binding, dataRuntimeProtocol]).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><title>Thumbnail capture</title>
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{border:0;display:block;width:100%;height:100%}</style>
<body><script nonce="${nonce}">(${installThumbnailHost.toString()})(...${args})</script></body>`;
}
