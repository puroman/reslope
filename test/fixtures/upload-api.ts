import { routes } from "../../apps/api/src/http/listener";
import { rbacQuery } from "@/lib/db";
import { runNextPackageJob } from "@/lib/package-jobs";

type Exchange = { method: string; path: string; key: string | null };
type Rule = { match: (exchange: Exchange) => boolean; times: number; effect: (run: () => Promise<Response>, rule: Rule) => Promise<Response> };

/** The product's own API with a connection that tests can cut before or after a request takes effect. */
export function uploadApi() {
  const app = routes("", new AbortController().signal);
  const log: Exchange[] = [];
  let rules: Rule[] = [];
  const on = (match: Rule["match"], effect: Rule["effect"], times = 1) => { rules.push({ match, effect, times }); };
  const cut = () => { throw new TypeError("Connection lost"); };

  return {
    log,
    reset() { log.length = 0; rules = []; },
    count: (match: Rule["match"]) => log.filter(match).length,
    /** The request never reaches the server. */
    loseRequest: (match: Rule["match"], times?: number) => on(match, async () => cut(), times),
    /** The server does the work, but its answer never arrives. A refusal arrives, and leaves the rule for the next request. */
    loseAnswer: (match: Rule["match"], times?: number) => on(match, async (run, rule) => {
      const answer = await run();
      if (answer.ok) return cut();
      rule.times++;
      return answer;
    }, times),
    refuse: (match: Rule["match"], status: number, body: unknown = {}, times?: number) => on(match, async () => Response.json(body, { status }), times),
    hold(match: Rule["match"]) {
      let release = () => {}, arrived = () => {};
      const opened = new Promise<void>(resolve => { release = resolve; });
      const reached = new Promise<void>(resolve => { arrived = resolve; });
      on(match, async run => { arrived(); await opened; return run(); });
      return { arrived: reached, release };
    },
    /** What a page's fetch does: resolves paths, sends its origin and keeps cookies. */
    visitor(): typeof fetch {
      const cookies = new Map<string, string>();
      return async (input, init) => {
        const request = new Request(new URL(String(input), "http://localhost"), init);
        request.headers.set("origin", "http://localhost");
        if (cookies.size) request.headers.set("cookie", [...cookies].map(pair => pair.join("=")).join("; "));
        const response = await this.handle(request);
        for (const cookie of response.headers.getSetCookie()) cookies.set(...cookie.split(";")[0].split("=", 2) as [string, string]);
        return response;
      };
    },
    async handle(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      const exchange = { method: request.method, path: pathname, key: request.headers.get("idempotency-key") };
      log.push(exchange);
      const run = async () => {
        if (request.method === "GET" && pathname.startsWith("/api/v1/uploads/")) await runNextPackageJob();
        return app.fetch(request);
      };
      const rule = rules.find(({ match, times }) => times > 0 && match(exchange));
      if (!rule) return run();
      rule.times--;
      return rule.effect(run, rule);
    },
    async publishedTitles() {
      while (await runNextPackageJob());
      return (await rbacQuery("SELECT title FROM sites WHERE deleted_at IS NULL ORDER BY created_at")).map(row => String(row.title));
    },
  };
}
export const isPost = (path: string | RegExp) => (exchange: Exchange) => exchange.method === "POST" && (typeof path === "string" ? exchange.path === path : path.test(exchange.path));
export const isPut = (path: RegExp) => (exchange: Exchange) => exchange.method === "PUT" && path.test(exchange.path);
