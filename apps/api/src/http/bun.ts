import { draftPreviews } from "@/lib/application/hosted-sites/previews";
import { hostedSiteReader } from "@/lib/hosted-site-reader";
import { enterApp } from "@/lib/workspace-gate";
import { internalSites } from "./internal-sites";
import { hostGate } from "@reslope/contracts/hosted-sites";
import { config, limits } from "@/lib/config";
import { trackResponseWork, withAfterResponse } from "@/lib/deferred-work";
import { setTimeout as delay } from "node:timers/promises";
import { routes } from "./listener";

declare const Bun: {
  serve(options: {
    hostname: string;
    port: number;
    development: false;
    idleTimeout: number;
    maxRequestBodySize: number;
    fetch(request: Request): Promise<Response>;
  }): { url: URL; pendingRequests: number; stop(force: boolean): Promise<void> };
};

export async function dispatch(request: Request, fetch: (request: Request) => Response | Promise<Response>) {
  let callbacks: Array<() => void> | undefined = [];
  function finish() {
    const queue = callbacks;
    callbacks = undefined;
    queue?.forEach(run => run());
  }
  try {
    const response = await withAfterResponse(run => {
      if (callbacks) callbacks.push(run);
      else run();
    }, () => fetch(request));
    if (!callbacks.length || !response.body) {
      finish();
      return response;
    }
    // Only interpose a stream for routes that scheduled post-response work.
    const { signal } = request;
    let abort: () => void;
    const stream = new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        // Break backpressure even if the client disconnected before the first read.
        abort = () => controller.error(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      },
    });
    trackResponseWork(response.body.pipeTo(stream.writable).finally(() => {
      signal.removeEventListener("abort", abort);
      finish();
    }));
    return new Response(stream.readable, response);
  } catch (error) {
    finish();
    throw error;
  }
}

export type Handler = (request: Request) => Response | Promise<Response>;

/** `front` answers in place of the API routes and may pass requests on to them. */
export function listenBun(hostname: string, port: number, basePath: string, front?: (api: Handler) => Handler) {
  const sites = config.hostedSites;
  if (sites && (!config.internalToken || !config.sitesAskToken || config.internalToken === config.sitesAskToken)) {
    throw new Error("Sites requires distinct RESLOPE_INTERNAL_TOKEN and RESLOPE_SITES_ASK_TOKEN");
  }
  const shutdown = new AbortController();
  const app = routes(basePath, shutdown.signal);
  const api: Handler = request => app.fetch(request);
  const handle = front?.(api) ?? api;
  const pending = new Set<Promise<Response>>();
  const server = Bun.serve({
    hostname, port, development: false,
    idleTimeout: 0, // Long-lived event streams
    maxRequestBodySize: Math.max(128 * 1024 * 1024, limits.maxBytes, limits.archiveMaxBytes, limits.inlineUploadMaxBytes),
    fetch(request) {
      if (sites) {
        const url = new URL(request.url);
        const early = hostGate(sites, request.headers.get("host") ?? "", url.pathname + url.search, request.method);
        if (early) return Promise.resolve(early);
      }
      const response = dispatch(request, sites ? visitor => enterApp(sites, visitor, handle) : handle);
      pending.add(response);
      return response.finally(() => pending.delete(response));
    },
  });
  const internal = sites && Bun.serve({
    hostname, port: config.internalPort, development: false, idleTimeout: 10, maxRequestBodySize: 8192,
    fetch: internalSites(sites, config.internalToken, config.sitesAskToken, hostedSiteReader, draftPreviews),
  });
  return {
    origin: server.url.origin,
    async close() {
      const stopped = Promise.all([server.stop(false), internal?.stop(false)]);
      shutdown.abort();
      // Bun also waits for connections that never sent a request, and browsers keep such ones ready. Answers on their way count as requests.
      while (await Promise.race([stopped, delay(50, true)]) && (server.pendingRequests || internal?.pendingRequests));
      await Promise.allSettled(pending);
      await Promise.all([server.stop(true), internal?.stop(true)]);
    },
  };
}
