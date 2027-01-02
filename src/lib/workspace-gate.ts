// The front door of the app on Reslope Cloud: acme.reslope.space is the app of the workspace acme, and the main address is the app of everybody.
import { classifyHost, hostname, workspaceName, type SiteConfig } from "@reslope/contracts/hosted-sites";
import { config } from "./config";
import { rbacQuery } from "./db";
import { googleDocsCallbackPath } from "./google-docs-oauth";
import { openTenant } from "./hosted-sites/tenants";
import { linearCallbackPath } from "./linear-oauth";
import { onWorkspaceHost } from "./workspace-host";

const callbacks = () => [config.oidcRedirectPath, linearCallbackPath, googleDocsCallbackPath].map(path => config.basePath + path);
/** The end of a sign-in that began on the address of a workspace. */
function sendOn(sites: SiteConfig, url: URL): Response | null {
  if (!callbacks().includes(url.pathname)) return null;
  const [state, name, ...more] = (url.searchParams.get("state") ?? "").split("~");
  if (!name || more.length || !sites.workspaces || workspaceName(sites, `${name}.${sites.workspaces}`) !== name) return null;
  url.searchParams.set("state", state);
  // The workspace checks the state against the cookie that it gave this browser, so nobody can send somebody else's code there.
  return new Response(null, { status: 303, headers: { Location: `https://${name}.${sites.workspaces}${url.pathname}${url.search}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

export async function workspaceAt(sites: SiteConfig, host: string) {
  const name = workspaceName(sites, host);
  return name ? openTenant(rbacQuery, name) : null;
}
export async function enterApp(sites: SiteConfig, request: Request, run: (request: Request) => Response | Promise<Response>): Promise<Response> {
  const host = hostname(request.headers.get("host") ?? "");
  if (!host || classifyHost(sites, host) !== "workspace") return (request.method === "GET" && sites.workspaces && sendOn(sites, new URL(request.url))) || run(request);
  const workspace = await workspaceAt(sites, host);
  if (!workspace?.open) return Response.json(workspace ? { error: "This workspace is suspended.", code: "workspace_suspended" } : { error: "Not found" }, { status: workspace ? 403 : 404, headers: { "Cache-Control": "no-store" } });
  return onWorkspaceHost({ id: workspace.id, name: workspaceName(sites, host)!, origin: `https://${host}` }, () => run(request));
}
