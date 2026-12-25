import { Hono, type Context } from "hono";

type Adapter = (c: Context) => Response | Promise<Response>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
type Route = Partial<Record<Method, Adapter>>;

export function withRequest(handler: (request: Request) => Response | Promise<Response>): Adapter {
  return c => handler(c.req.raw);
}

export function withParam<K extends string>(
  name: K,
  handler: (request: Request, context: { params: Promise<Record<K, string>> }) => Response | Promise<Response>,
): Adapter {
  return c => handler(c.req.raw, { params: Promise.resolve({ [name]: c.req.param()[name] } as Record<K, string>) });
}

/** For an address with several parts to fill in. */
export function withParams<Names extends string>(handler: (request: Request, context: { params: Promise<Record<Names, string>> }) => Promise<Response>): Adapter {
  return c => handler(c.req.raw, { params: Promise.resolve(c.req.param() as Record<Names, string>) });
}

export function identityRouter(routes: Record<string, Route>) {
  const app = new Hono();
  for (const [path, methods] of Object.entries(routes)) {
    for (const [method, handle] of Object.entries(methods)) {
      app.on(method, path, async c => {
        const response = await handle(c);
        if (path.startsWith("/api/")) response.headers.set("cache-control", "private, no-store");
        return response;
      });
    }
    const allow = [...new Set([...Object.keys(methods), ...(methods.GET ? ["HEAD"] : []), "OPTIONS"])].sort().join(", ");
    if (!methods.OPTIONS) app.options(path, () => new Response(null, { status: 204, headers: { allow } }));
    app.all(path, () => new Response(null, { status: 405, headers: { allow } }));
  }
  return app;
}
