import { once } from "node:events";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const listen = async (server: Server) => {
  await once(server.listen(0, "127.0.0.1"), "listening");
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
};

/** The answer of the API. `status` is also the status of the response. */
type Answer = { status?: number; [field: string]: unknown } | null;
const query = { page: 0, pageSize: 30, q: "", sort: "updated", kind: "all", tags: [] };

/** What the interface asks a server for, without an account. `slugs` are the public artifacts. Returns null for an address that it does not know. */
export function answerApi(place: string, slugs: string[], route: string, user: object | null = null): Answer {
  const site = (slug: string) => ({ slug, title: `${slug} of ${place}`, description: "", kind: "single", createdAt: 1, updatedAt: 1, tags: [] });
  if (route === "/api/v1/instance") return { displayName: place, signInEnabled: true, guestSignInEnabled: false, apiVersions: ["1"] };
  if (route === "/api/v1/auth/me") return { oidcEnabled: true, isAdmin: false, user };
  if (route === "/api/v1/feed") return { status: 401 };
  if (route === "/api/v1/explore") return { sites: slugs.map(site), total: slugs.length, query };
  const slug = slugs.find(name => route === "/api/v1/artifacts/" + name);
  return slug ? { ...site(slug), version: { id: "ver-1" } } : null;
}

export function sendJson(response: ServerResponse, body: Answer) {
  response.writeHead(body?.status ?? (body ? 200 : 404), { "content-type": "application/json" }).end(JSON.stringify(body ?? {}));
}

/** An uploaded page, with the policy that a server sends for one. */
export function sendUpload(response: ServerResponse, html: string) {
  response.writeHead(200, { "content-type": "text/html", "content-security-policy": "sandbox allow-forms allow-modals allow-popups allow-scripts" }).end(html);
}

export const pathOf = (request: IncomingMessage) => request.url!.split("?")[0];
