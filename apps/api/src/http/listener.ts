import { API_VERSION, API_VERSION_HEADER, replacedApiPath } from "@reslope/contracts/api-paths";
import { agentRecovery, AGENT_HELP_HEADER } from "@reslope/contracts/agent-recovery";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { errorResponse, privateJson } from "@/lib/api-http";
import { assertPresentedBearerAlive, assertTokenNotEnded } from "@/lib/auth";
import { refuseForgedWrite } from "@/lib/csrf";
import { requestCookies } from "@/lib/http";
import { requestBase } from "@/lib/public-base";
import { presentsToken } from "@/lib/publish-token";
import { resolveSession } from "@/lib/session";
import { AuthError, TokenRejectedError } from "@/lib/sign-in/errors";
import { Hono } from "hono";
import { getPath } from "hono/utils/url";
import { rbacQuery } from "@/lib/db";
import * as mcp from "@/lib/mcp/transport";
import { PUT as writeChunk } from "@/lib/application/upload-chunk";
import { POST as commitUpload } from "@/lib/application/upload-commit";
import { PUT as writeFile } from "@/lib/application/upload-file";
import * as uploadHandoff from "@/lib/application/upload-handoff";
import { DELETE as cancelUpload, GET as uploadStatus } from "@/lib/application/upload-status";
import { GET as listUploads, POST as openUpload } from "@/lib/application/uploads";
import { routePath } from "./api-paths";
import { answerInBothNames, requestInOldNames } from "./names";
import { agentDocumentRoutes } from "./agent-document-routes";
import { previewRoutes } from "./preview-routes";
import { accountRoutes } from "./account-routes";
import { shareReaderRoutes } from "./share-reader-routes";
import { siteRoutes } from "./site-routes";
import { restrictAgentToken } from "@/lib/application/hosted-sites/http";
import { discoveryRoutes, identityRoutes } from "./identity-routes";
import { publicationRoutes } from "./publication-routes";
import { compatibilityRoutes } from "./compatibility-routes";
import { finishBrowserLogin, startBrowserLogin } from "@/lib/application/identity/browser";
import { OIDC_CALLBACK_PATHS } from "@/lib/config";
import { readExplore, readFeed } from "../directory";
import { GET as readAnonymousFeed } from "@/lib/application/anonymous-feed";
import { readInstance } from "@/lib/application/instance";

export function routes(basePath: string, shutdown: AbortSignal) {
  // Addresses from before 0.4, such as /api/v1/tenants, reach the same handlers.
  const app = new Hono({ getPath: request => routePath(request, basePath) });
  app.use(async (c, next) => {
    await next();
    if (/^\/api\/v\d/.test(c.req.path.slice(basePath.length))) {
      c.header(API_VERSION_HEADER, API_VERSION);
      // The path is decoded, and a header takes only ASCII. An escape that was left in it stays as it is.
      if (getPath(c.req.raw) !== c.req.path) c.header("Link", `<${encodeURI(c.req.path).replaceAll("%25", "%")}>; rel="successor-version"`);
    }
    if (c.res.status >= 400) c.header(AGENT_HELP_HEADER, agentRecovery(requestBase(c.req.raw), c.res.status));
  });
  // One check for every route, before any handler or other middleware can change something.
  app.use(async (c, next) => await refuseForgedWrite(c.req.raw, c.req.path.slice(basePath.length)) ?? next());
  app.use(async (c, next) => restrictAgentToken(c.req.raw, c.req.path.slice(basePath.length)) ?? next());
  const misplaced = (error: string, code: string) => privateJson({ error, code }, 400);
  app.use(basePath + "/api/*", async (c, next) => {
    const address = replacedApiPath(c.req.path.slice(basePath.length));
    if (!address) return next();
    return privateJson({ error: `Reslope 0.4 removed this address. Update the program that asks for it, or use ${address} in your own.`, code: "address_removed" }, 410);
  });
  app.use(basePath + "/api/v1/*", async (c, next) => {
    const path = c.req.path.slice(basePath.length), request = await requestInOldNames(c.req.raw, path);
    if (!request) return misplaced("An old and a new name for the same field have different values. Send one of them.", "two_names");
    c.req.raw = request;
    await next();
    const answer = await answerInBothNames(c.res, path);
    if (answer === c.res) return;
    c.res = undefined;
    c.res = answer;
  });
  // A ticket decides whose account these are for, whoever is signed in.
  for (const [method, path] of [["POST", "/api/v1/device/start"], ["POST", "/api/v1/device/poll"], ["PUT", "/api/v1/uploads/:versionId/handoff"]]) {
    app.on(method, basePath + path, async (c, next) => c.req.raw.headers.has(ACCOUNT_HEADER)
      ? misplaced(`This address does not use the signed-in account. Leave out ${ACCOUNT_HEADER}.`, "account_not_used") : next());
  }
  app.use(async (c, next) => {
    const request = c.req.raw, { headers, method } = request, account = headers.get(ACCOUNT_HEADER);
    if (account === null || !c.req.path.startsWith(basePath + "/api/v1/")) return next();
    if (presentsToken(request) && requestCookies(request).hasSession) {
      return misplaced(`Send a token or a session cookie with ${ACCOUNT_HEADER}, not both.`, "two_credentials");
    }
    const refusal = () => resolveSession(request, { readOnly: true }).then(() => null, error => error instanceof AuthError
      ? privateJson({ error: error.message, code: "session_ended" }, 401) : errorResponse(error));
    const refused = await refusal();
    if (refused) return refused;
    await next();
    // The session can end while a handler runs. Whether a write was saved by then is unknown, so its answer goes out without the header.
    const ended = c.res.status === 401 ? await refusal() : null;
    if (!ended) c.header(ACCOUNT_HEADER, account);
    else if (["GET", "HEAD"].includes(method)) {
      c.res = undefined;
      c.res = ended;
    }
  });
  // What a program needs to sign in again stays open to it.
  const renewal = ["/api/v1/instance", "/api/v1/device/start", "/api/v1/device/poll"].map(path => basePath + path);
  app.use(basePath + "/api/*", async (c, next) => {
    const request = c.req.raw;
    if (renewal.includes(c.req.path)) return next();
    try { await assertTokenNotEnded(request); } catch (error) { return errorResponse(error); }
    await next();
    // Without this, a token that does not work looks like a missing right or a missing artifact. An upload ticket is checked without the token.
    const ticket = request.method === "PUT" && /\/uploads\/[^/]+\/handoff$/.test(c.req.path);
    if ([401, 403, 404].includes(c.res.status) && request.headers.has("authorization") && !ticket) {
      try { await assertPresentedBearerAlive(request, await resolveSession(request, { readOnly: true })); } catch (error) {
        if (!(error instanceof TokenRejectedError)) return;
        c.res = undefined;
        c.res = errorResponse(error);
      }
    }
  });
  const mounted = new Hono().basePath(basePath || "/");
  const version = "/api/v1/uploads/:versionId";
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
  mounted.route("/", previewRoutes());
  mounted.route("/", agentDocumentRoutes());
  mounted.route("/", identityRoutes());
  mounted.route("/", discoveryRoutes());
  if (basePath) app.route("/", discoveryRoutes(basePath));
  mounted.route("/", accountRoutes());
  // After the routes of accounts, where `/admin/workspaces/availability` is an address and not the name of a workspace.
  mounted.route("/", siteRoutes());
  mounted.route("/", shareReaderRoutes());
  mounted.get("/api/auth/login", c => startBrowserLogin(c.req.raw));
  for (const path of OIDC_CALLBACK_PATHS) mounted.get(path, c => finishBrowserLogin(c.req.raw));
  mounted.post("/mcp", c => mcp.POST(c.req.raw));
  mounted.on(["GET", "DELETE"], "/mcp", () => mcp.GET());
  mounted.get("/api/v1/uploads", c => listUploads(c.req.raw));
  mounted.post("/api/v1/uploads", c => openUpload(c.req.raw));
  mounted.get(version, c => uploadStatus(c.req.raw, params(c.req.param("versionId"))));
  mounted.delete(version, c => cancelUpload(c.req.raw, params(c.req.param("versionId"))));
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
    ["/api/v1/uploads", "GET, HEAD, OPTIONS, POST"],
    [version, "DELETE, GET, HEAD, OPTIONS"],
    [`${version}/chunks`, "OPTIONS, PUT"],
    [files, "OPTIONS, PUT"],
    [`${version}/commit`, "OPTIONS, POST"],
    [handoff, "OPTIONS, POST, PUT"],
  ] as const;
  for (const [path, allow] of allowByRoute) {
    mounted.options(path, () => new Response(null, { status: 204, headers: { allow } }));
    mounted.all(path, () => new Response(null, { status: 405 }));
  }
  mounted.all("/api/:version{v[0-9]+}/*", c => c.req.param("version") === "v" + API_VERSION ? c.notFound() : c.json({
    error: `This server speaks API version ${API_VERSION}. Update the app or the server.`,
    code: "api_version_unsupported",
    apiVersions: [API_VERSION],
  }, 404));
  app.route("/", mounted);
  return app;
}
