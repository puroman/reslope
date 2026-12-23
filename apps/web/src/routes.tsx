import { meRedirectTarget } from "@reslope/ui/me-redirect";
import { redirect, type LoaderFunction, type LoaderFunctionArgs, type RouteObject } from "react-router";
import { Shell } from "./shell";
import type { PageName } from "./presentation";

import { adminRoutes, type AdminRoute } from "./admin-routes";

type Load = (request: Request, page: PageName, identifier?: string, adminView?: AdminRoute["view"], file?: string) => ReturnType<LoaderFunction>;

export function routes(load: Load): RouteObject[] {
  const loader = (page: PageName) => ({ request, params }: LoaderFunctionArgs) => load(request, page, params.slug ?? params.token);
  return [
    ...adminRoutes.map(({ id, path, view }) => ({ id, path, caseSensitive: true, Component: Shell,
      loader: ({ request, params }: LoaderFunctionArgs) => load(request, "admin-console", params.tenantId, view) })),
    { id: "me", path: "/me", caseSensitive: true, loader: ({ request }) => redirect(meRedirectTarget(new URL(request.url).searchParams), 307) },
    { id: "home", index: true, loader: loader("home"), Component: Shell },
    { id: "explore", path: "/explore", caseSensitive: true, loader: loader("explore"), Component: Shell },
    { id: "authorize", path: "/oauth/authorize", caseSensitive: true, loader: loader("authorize"), Component: Shell },
    { id: "activate", path: "/activate", caseSensitive: true, loader: loader("activate"), Component: Shell },
    { id: "account", path: "/account", caseSensitive: true, loader: loader("account"), Component: Shell },
    { id: "claim", path: "/me/claim", caseSensitive: true, loader: loader("claim"), Component: Shell },
    { id: "tenants", path: "/tenants", caseSensitive: true, loader: loader("tenants"), Component: Shell },
    { id: "sharing-preferences", path: "/me/sharing", caseSensitive: true, loader: loader("sharing-preferences"), Component: Shell },
    { id: "authorization", path: "/authorization", caseSensitive: true, loader: loader("authorization"), Component: Shell },
    { id: "notifications", path: "/notifications", caseSensitive: true, loader: loader("notifications"), Component: Shell },
    { id: "notification-target", path: "/notifications/:id", caseSensitive: true, Component: Shell,
      loader: ({ request, params }) => load(request, "notification-target", params.id) },
    { id: "agent-setup", path: "/for-agents", caseSensitive: true, loader: loader("agent-setup"), Component: Shell },
    { id: "agent-reference", path: "/for-agents/reference", caseSensitive: true, loader: loader("agent-reference"), Component: Shell },
    { id: "publish-from-page", path: "/publish-from-page", caseSensitive: true, loader: loader("publish-from-page"), Component: Shell },
    { id: "publish", path: "/publish", caseSensitive: true, loader: loader("publish"), Component: Shell },
    { id: "collection", path: "/c/:token", caseSensitive: true, loader: loader("collection"), Component: Shell },
    { id: "share", path: "/v/:token", caseSensitive: true, loader: loader("share"), Component: Shell },
    { id: "comments", path: "/s/:slug/comments", caseSensitive: true, loader: ({ request, params }) => {
      const thread = new URL(request.url).searchParams.get("thread");
      const query = new URLSearchParams({ comments: "all" });
      if (thread && /^[A-Za-z0-9_-]{1,128}$/.test(thread)) query.set("thread", thread);
      return redirect(`/s/${encodeURIComponent(params.slug ?? "")}?${query}`, 307);
    } },
    { id: "editor", path: "/s/:slug/edit", caseSensitive: true, loader: loader("editor"), Component: Shell },
    { id: "artifact", path: "/s/:slug/*", caseSensitive: true, loader: ({ request, params }) => {
      return load(request, "artifact", params.slug, undefined, params["*"]);
    }, Component: Shell },
    { id: "not-found", path: "*", loader: loader("not-found"), Component: Shell },
  ];
}
