import { GET, POST, readTarget } from "@/lib/application/account/notifications";
import * as follow from "@/lib/application/discussions/subscription";
import type { NotificationPage } from "@reslope/contracts/notifications";
import type { BrowserNotificationTarget } from "@reslope/contracts/browser";

async function answer<T>(response: Response | Promise<Response>): Promise<T> {
  const settled = await response, body = await settled.json();
  if (!settled.ok) throw Object.assign(new Error(body.error), { statusCode: settled.status });
  return body;
}
const get = (request: Request, query: Record<string, string> = {}) =>
  new Request(`${new URL(request.url).origin}/api/v1/notifications?${new URLSearchParams(query)}`, { headers: request.headers });
const post = (request: Request, body: unknown) =>
  new Request(request.url, { method: "POST", headers: request.headers, body: JSON.stringify(body) });

export const listNotifications = (request: Request, unread = false, before?: { time: number; id: string }) =>
  answer<NotificationPage>(GET(get(request, {
    ...(unread ? { unread: "1" } : {}), ...(before ? { before: String(before.time), id: before.id } : {}),
  })));
export const hasUnreadNotifications = (request: Request) =>
  answer<{ hasUnread: boolean }>(GET(get(request, { badge: "1" })));
export const markNotificationsRead = (request: Request, id?: string, through?: number) =>
  answer<{ ok: true }>(POST(post(request, { id, through })));
export const notificationTarget = (request: Request, id: string) =>
  answer<BrowserNotificationTarget>(readTarget(request, { params: Promise.resolve({ id }) }))
    .catch(error => { if (error.statusCode === 404) return null; throw error; });
export const subscription = (request: Request, slug: string, threadId: string, following?: boolean) => {
  const context = { params: Promise.resolve({ slug, threadId }) };
  return answer<{ following: boolean }>(following === undefined
    ? follow.GET(request, context) : follow.POST(post(request, { following }), context));
};
