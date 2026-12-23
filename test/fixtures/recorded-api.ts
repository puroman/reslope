import type { IncomingMessage, ServerResponse } from "node:http";
import { text } from "node:stream/consumers";

export type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null; reason: string };
type Rule = { match: (call: Call) => boolean; status?: number; arrive: () => void; opened?: Promise<void> };

/** Serves `answer` and records its calls. Tests can hold or refuse the next call that matches. */
export function recordedApi(answer: (call: Call) => [status: number, body: unknown], restart: () => void) {
  const calls: Call[] = [], rules: Rule[] = [];
  function reset() {
    calls.length = rules.length = 0;
    restart();
  }
  reset();
  return {
    calls,
    reset,
    writes: () => calls.filter(call => call.method !== "GET"),
    refuse(status: number, match: Rule["match"]) { rules.push({ match, status, arrive: () => {} }); },
    hold(match: Rule["match"]) {
      let release!: () => void, arrive!: () => void;
      const opened = new Promise<void>(resolve => { release = resolve; }), arrived = new Promise<void>(resolve => { arrive = resolve; });
      rules.push({ match, arrive, opened });
      return { arrived, release };
    },
    async handle(request: IncomingMessage, response: ServerResponse) {
      const url = new URL(request.url!, "http://fixture");
      const sent = await text(request);
      const call: Call = { method: request.method!, path: url.pathname, query: url.searchParams, body: sent ? JSON.parse(sent) : null,
        reason: decodeURIComponent(String(request.headers["x-management-reason"] ?? "")) };
      calls.push(call);
      const index = rules.findIndex(rule => rule.match(call));
      const [rule] = index < 0 ? [] : rules.splice(index, 1);
      rule?.arrive();
      await rule?.opened;
      const [status, body] = rule?.status ? [rule.status, { error: "Refused" }] : answer(call);
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    },
  };
}
