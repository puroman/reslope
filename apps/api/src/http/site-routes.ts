import { siteOperations, type SiteOperation } from "@reslope/contracts/site-operations";
import { answerOperation } from "@/lib/application/hosted-sites/http";
import { Hono } from "hono";

/** Every operation of Sites at its address. They exist with RESLOPE_SITES off too, and then say so. */
export function siteRoutes() {
  const app = new Hono(), methods = new Map<string, string[]>();
  for (const operation of siteOperations as readonly SiteOperation[]) {
    const path = operation.path.replace(/\{(\w+)\}/g, ":$1");
    methods.set(path, [...methods.get(path) ?? [], operation.method]);
    app.on(operation.method, path, c => answerOperation(operation, c.req.raw, c.req.param() as Record<string, string>));
  }
  for (const [path, known] of methods) {
    const allow = [...new Set([...known, ...known.includes("GET") ? ["HEAD"] : [], "OPTIONS"])].sort().join(", ");
    app.options(path, () => new Response(null, { status: 204, headers: { allow } }));
    app.all(path, () => new Response(null, { status: 405, headers: { allow } }));
  }
  return app;
}
