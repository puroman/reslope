import { randomBytes } from "node:crypto";
import { expect, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertPublishToken } from "@/lib/db-accounts";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { INIT_TENANT } from "@/lib/rbac";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { putTenantAdmin } from "@/lib/role-bindings";
import { routes } from "../../apps/api/src/http/listener";
import { bearer, draft, home, type Member } from "./agent-account";

export const app = routes("", new AbortController().signal);
export type Headers = Record<string, string>;
export const month = 30 * 86_400_000;

/** The text of an answer. A ZIP loses the times in it, which differ between two downloads of the same files. */
function timeless(bytes: ArrayBuffer) {
  const raw = Buffer.from(bytes), zip = raw.toString("latin1");
  return zip.startsWith("PK\x03\x04") ? zip.replace(/(PK\x03\x04.{6}|PK\x01\x02.{8}).{4}/gs, "$1") : raw.toString();
}

export async function send(method: string, path: string, headers: Headers = {}, data?: unknown) {
  __resetRateLimitForTests();
  const response = await app.request(home + path, {
    method, body: typeof data === "string" || data === undefined ? data : JSON.stringify(data),
    headers: { ...(data !== undefined && { "content-type": "application/json" }), ...headers },
  });
  // A feed of changes stays open.
  const stream = response.headers.get("content-type")?.startsWith("text/event-stream");
  const text = stream ? (await response.body!.cancel(), "") : timeless(await response.arrayBuffer());
  await flushAfterResponseForTests();
  return { status: response.status, text, get json() { return JSON.parse(text); } };
}
export type Answer = Awaited<ReturnType<typeof send>>;
export const brief = ({ status, json }: Answer) => [status, json.code];
export const made = async (...call: Parameters<typeof send>) => {
  const answer = await send(...call);
  expect(answer.status, call[1] + answer.text).toBeLessThan(300);
  return answer.json;
};
export const administers = (user: Member) => putTenantAdmin(rbacQuery, INIT_TENANT, user.id, true, null);
export const serverAdmins = (...users: Member[]) => vi.stubEnv("RESLOPE_ADMIN_EMAILS", users.map(user => user.email).join());

export async function token(user: Member, scopes: string | null = null, expiresAt: number | null = scopes ? Date.now() + month : null) {
  const secret = "ahp_" + randomBytes(24).toString("base64url"), id = sha256hex(secret);
  await insertPublishToken({ id, userId: user.id, name: "Laptop", createdAt: Date.now(), scopes, expiresAt });
  return { id, headers: bearer(secret) as Headers, end: (at = Date.now() - 1) => rbacQuery("UPDATE publish_tokens SET expires_at=$1 WHERE id=$2", [at, id]) };
}

export const table = app.routes.filter(({ method, path }) => !["ALL", "OPTIONS"].includes(method) && !path.includes("*"));
/** Artifacts and an open upload with this title. */
export async function library(headers: Headers) {
  const { slug, versionId } = await made("POST", "/api/v1/artifacts", headers, { ...draft, capabilities: { db: {} } });
  const upload = (await made("POST", "/api/v1/uploads", headers, { title: "Transect" })).versionId as string;
  const share = (await made("POST", `/api/v1/artifacts/${slug}/shares`, headers, { policy: "login" })).token as string;
  await made("PUT", `/api/v1/artifacts/${slug}/sharing`, headers, { visibility: "private" });
  return { slug: slug as string, versionId: versionId as string, upload, share };
}
export type Library = Awaited<ReturnType<typeof library>>;
export const fill = (path: string, { slug, versionId, upload, share }: Library, user: string) => path.replace("uploads/:versionId", "uploads/" + upload)
  .replace(":slug", slug).replace(":versionId", versionId).replace("shares/:token", "shares/" + share).replace(/(users|members)\/:\w+/, "$1/" + user)
  .replace(/workspaces\/:\w+/, "workspaces/" + INIT_TENANT).replace(/:\w+(?:\{[^}]*\})?/g, "x1");

/** Without what only differs between two artifacts, two tokens or two moments. */
export const plain = (text: string, items: Library) => Object.entries(items).reduce((all, [name, value]) => all.replaceAll(value, name), text)
  .replace(/,"token":\{.*?\}/, "").replace(/~?v3\.[\w.-]+|[\da-f]{8}-[\da-f-]{27}|[\da-f]{12,}|\b[\da-f]{6}\b|\b\d{10,13}\b|\d{4}-\d\d-\d\dT[\d:.]+Z/g, "*");
