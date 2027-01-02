import { agentRecovery, AGENT_HELP_HEADER } from "@reslope/contracts/agent-recovery";
import type { IncomingHttpHeaders } from "node:http";

const CARD_IMAGE_PATH = /^\/(?:s|v)\/[A-Za-z0-9_.~-]{1,256}\/og-image\.png$/;
const REQUEST_HEADERS = ["accept", "if-none-match", "if-modified-since"] as const;
const RESPONSE_HEADERS = [
  "content-type", "content-length", "cache-control", "etag", "last-modified",
  "x-content-type-options", "content-security-policy",
] as const;
const UPSTREAM_TIMEOUT_MS = 10_000;

export function isCardImagePath(localPath: string): boolean {
  return CARD_IMAGE_PATH.test(localPath) && !/\/\.{1,2}\//.test(localPath);
}

export async function relayCardImage(
  apiBaseUrl: string,
  localPath: string,
  request: { method: string; headers: IncomingHttpHeaders; signal: AbortSignal },
  responseHeaders: Headers,
  secure: boolean,
  recoveryBase: string,
  send: typeof fetch = fetch,
): Promise<Response> {
  const head = request.method === "HEAD";
  const headers = new Headers({ "accept-encoding": "identity", "x-forwarded-proto": secure ? "https" : "http" });
  for (const name of REQUEST_HEADERS) {
    const value = request.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  let upstream: Response;
  try {
    upstream = await send(apiBaseUrl + localPath, {
      method: head ? "HEAD" : "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
    });
  } catch (error) {
    if (request.signal.aborted) throw error;
    console.error("Unable to reach the API for a card image", error);
    responseHeaders.set(AGENT_HELP_HEADER, agentRecovery(recoveryBase, 502));
    responseHeaders.set("Content-Type", "text/plain; charset=utf-8");
    responseHeaders.set("Cache-Control", "no-store");
    return new Response(head ? null : "Card image unavailable", { status: 502, headers: responseHeaders });
  }
  const status = upstream.status;
  if (status >= 300 && status < 400 && status !== 304) {
    await upstream.body?.cancel();
    responseHeaders.set(AGENT_HELP_HEADER, agentRecovery(recoveryBase, 404));
    responseHeaders.set("Cache-Control", "no-store");
    return new Response(null, { status: 404, headers: responseHeaders });
  }
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }
  if (status >= 400) responseHeaders.set(AGENT_HELP_HEADER, agentRecovery(recoveryBase, status));
  return new Response(head || status === 304 ? null : upstream.body, { status, headers: responseHeaders });
}
