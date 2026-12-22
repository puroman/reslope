import { agentRecovery, AGENT_HELP_HEADER } from "@reslope/contracts/agent-recovery";
import { requestBase } from "@/lib/public-base";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { createServer, type ServerResponse } from "node:http";
import { rbacQuery } from "@/lib/db";
import { withAfterResponse } from "@/lib/deferred-work";
import * as mcp from "@/lib/mcp/transport";
import { PUT as writeChunk } from "@/lib/application/upload-chunk";
import { POST as commitUpload } from "@/lib/application/upload-commit";
import { PUT as writeFile } from "@/lib/application/upload-file";
import * as uploadHandoff from "@/lib/application/upload-handoff";
import { GET as uploadStatus } from "@/lib/application/upload-status";
import { POST as openUpload } from "@/lib/application/uploads";
import { agentDocumentRoutes } from "./agent-document-routes";
import { previewRoutes } from "./preview-routes";
import { accountRoutes } from "./account-routes";
import { shareReaderRoutes } from "./share-reader-routes";
import { discoveryRoutes, identityRoutes } from "./identity-routes";
import { publicationRoutes } from "./publication-routes";
import { compatibilityRoutes } from "./compatibility-routes";
import { finishBrowserLogin, startBrowserLogin } from "@/lib/application/identity/browser";
import { OIDC_CALLBACK_PATHS } from "@/lib/config";
import { readAnonymousFeed, readExplore, readFeed } from "../directory";
import { readInstance } from "../instance";

export function routes(basePath: string, shutdown: AbortSignal) {
  const app = new Hono();
  app.use(async (c, next) => {
    await next();
    if (c.res.status >= 400) c.header(AGENT_HELP_HEADER, agentRecovery(requestBase(c.req.raw), c.res.status));
  });
  const mounted = new Hono().basePath(basePath || "/");
  const version = "/api/uploads/:versionId";
  const files = `${version}/files/:relpath{.+}`;
  const handoff = `${version}/handoff`;
  const params = (versionId: string) => ({ params: Promise.resolve({ versionId }) });

  app.get("/healthz", () => Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } }));
  app.get("/readyz", async () => {
    const headers = { "cache-control": "no-store" };
    try {
      if (shutdown.aborted) return Response.json({ status: "unavailable" }, { status: 503, headers });
      await rbacQuery("SELECT 1");
      return Response.json({ status: "ready" }, { headers });
    } catch {
      return Response.json({ status: "unavailable" }, { status: 503, headers });
    }
  });
  mounted.get("/api/v1/instance", () => readInstance());
  mounted.get("/api/v1/feed", c => readFeed(c.req.raw));
  mounted.get("/api/v1/anonymous-feed", c => readAnonymousFeed(c.req.raw));
  mounted.get("/api/v1/explore", c => readExplore(c.req.raw));
  mounted.route("/", publicationRoutes(shutdown));
  mounted.route("/", compatibilityRoutes());
  mounted.route("/", previewRoutes(basePath));
  mounted.route("/", agentDocumentRoutes());
  mounted.route("/", identityRoutes());
  mounted.route("/", discoveryRoutes());
  if (basePath) app.route("/", discoveryRoutes(basePath));
  mounted.route("/", accountRoutes());
  mounted.route("/", shareReaderRoutes());
  mounted.get("/api/auth/login", c => startBrowserLogin(c.req.raw));
  for (const path of OIDC_CALLBACK_PATHS) mounted.get(path, c => finishBrowserLogin(c.req.raw));
  mounted.post("/mcp", c => mcp.POST(c.req.raw));
  mounted.on(["GET", "DELETE"], "/mcp", () => mcp.GET());
  mounted.post("/api/uploads", c => openUpload(c.req.raw));
  mounted.get(version, c => uploadStatus(c.req.raw, params(c.req.param("versionId"))));
  mounted.put(`${version}/chunks`, c => writeChunk(c.req.raw, params(c.req.param("versionId"))));
  mounted.put(files, c => writeFile(c.req.raw, {
    params: Promise.resolve({ versionId: c.req.param("versionId"), relpath: c.req.param("relpath").split("/") }),
  }));
  mounted.post(`${version}/commit`, c => commitUpload(c.req.raw, params(c.req.param("versionId"))));
  mounted.post(handoff, c => uploadHandoff.POST(c.req.raw, params(c.req.param("versionId"))));
  mounted.put(handoff, c => uploadHandoff.PUT(c.req.raw, params(c.req.param("versionId"))));

  const allowByRoute = [
    ["/api/v1/instance", "GET, HEAD, OPTIONS"],
    ["/api/v1/feed", "GET, HEAD, OPTIONS"],
    ["/api/v1/anonymous-feed", "GET, HEAD, OPTIONS"],
    ["/api/v1/explore", "GET, HEAD, OPTIONS"],
    ["/api/auth/login", "GET, HEAD, OPTIONS"],
    ...OIDC_CALLBACK_PATHS.map(path => [path, "GET, HEAD, OPTIONS"] as const),
    ["/mcp", "DELETE, GET, HEAD, OPTIONS, POST"],
    ["/api/uploads", "OPTIONS, POST"],
    [version, "GET, HEAD, OPTIONS"],
    [`${version}/chunks`, "OPTIONS, PUT"],
    [files, "OPTIONS, PUT"],
    [`${version}/commit`, "OPTIONS, POST"],
    [handoff, "OPTIONS, POST, PUT"],
  ] as const;
  for (const [path, allow] of allowByRoute) {
    mounted.options(path, () => new Response(null, { status: 204, headers: { allow } }));
    mounted.all(path, () => new Response(null, { status: 405 }));
  }
  app.route("/", mounted);
  return app;
}

export function createHttpServer(basePath: string) {
  const shutdown = new AbortController();
  const app = routes(basePath, shutdown.signal);
  const inFlight = new Set<Promise<Response>>();
  const activeResponses = new Set<ServerResponse>();
  const listener = getRequestListener((request, { outgoing }) => {
    function schedule(run: () => void) {
      if (outgoing.writableFinished || outgoing.destroyed) {
        run();
        return;
      }
      const done = () => {
        outgoing.removeListener("finish", done);
        outgoing.removeListener("close", done);
        run();
      };
      outgoing.once("finish", done);
      outgoing.once("close", done);
    }
    const response = Promise.resolve(withAfterResponse(schedule, () => app.fetch(request)));
    inFlight.add(response);
    return response.finally(() => inFlight.delete(response));
  }, { overrideGlobalObjects: false });
  const server = createServer((request, response) => {
    activeResponses.add(response);
    function finished() {
      response.off("finish", finished);
      response.off("close", finished);
      activeResponses.delete(response);
      closeDrainedConnections();
    }
    response.once("finish", finished);
    response.once("close", finished);
    return listener(request, response);
  });
  function closeDrainedConnections() {
    if (shutdown.signal.aborted && activeResponses.size === 0) server.closeAllConnections();
  }
  return {
    server,
    stopStreams() {
      shutdown.abort();
      closeDrainedConnections();
    },
    async drainRequests() { await Promise.allSettled(inFlight); },
  };
}
