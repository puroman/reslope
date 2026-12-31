import { createArtifactClient } from "@reslope/client";
import { cleanName } from "@reslope/connections/names";
import { z } from "zod";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { about, answer } from "@/artifacts";
import type { Data, Library, Notice, NoticesAfter } from "@/data";
import { t } from "@/i18n";
import { markNotice } from "@/screens/marked";

/** The server sends 30 at a time, each with at most 240 characters of its text. */
const answerSize = 1024 * 1024;
const longestTitle = 500, longestExcerpt = 240;

// What a server says, as far as the app reads it. Names and texts are other people's.
const id = z.string().regex(/^[\w-]{1,200}$/), time = z.number().int().nonnegative(), yes = z.boolean().catch(false);
const text = (limit: number) => z.string().nullish().catch(null).transform(said => cleanName(said ?? "", limit));
const notice = z.object({
  id, createdAt: time, readAt: time.nullable(), available: z.literal(true), mentioned: yes, agent: yes, shared: yes,
  author: text(60), shareLabel: text(60), excerpt: text(longestExcerpt), siteTitle: text(longestTitle),
  versionNumber: z.number().int().positive().optional().catch(undefined),
  artifact: z.object({ slug: z.string().regex(/^[\w-]{1,100}$/), thumbnailVersion: z.string().regex(/^[\w.-]{1,150}$/).optional().catch(undefined) }).optional().catch(undefined),
}).transform(({ readAt, author, shareLabel, siteTitle, shared, id, createdAt, mentioned, agent, excerpt, versionNumber: version, artifact }): Notice => ({
  id, createdAt, mentioned, agent, excerpt, read: readAt !== null, author: author || undefined, title: siteTitle || t("Untitled"),
  ...(shared && { shared: { name: shareLabel || undefined } }), version,
  ...(artifact && { artifact: { slug: artifact.slug, title: siteTitle, kind: "single", cover: artifact.thumbnailVersion } }),
}));
const page = z.object({ items: z.array(z.unknown()), nextCursor: z.object({ time, id }).nullable() });

const unread = z.object({ hasUnread: z.boolean() });

/** One that cannot be read, or that this person may no longer open, says nothing. It is left out, and the others stay. */
export function readNotices(library: Library, after: NoticesAfter | undefined, signal: AbortSignal): ReturnType<Data["readNotices"]> {
  return answer(signal, async stop => {
    const query = after ? `?${new URLSearchParams({ before: `${after.time}`, id: after.id })}` : "";
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/notifications${query}`, { signal: stop, headers: { accept: "application/json" } });
    const bytes = response.status === 200 ? await readBytes(response, answerSize) : undefined, { items, nextCursor } = page.parse(JSON.parse(new TextDecoder().decode(bytes)));
    return { items: items.flatMap(each => notice.safeParse(each).data ?? []), next: nextCursor ?? undefined };
  });
}

const target = z.object({ slug: z.string().regex(/^[\w-]{1,100}$/), title: text(longestTitle), threadId: id, messageId: id, filePath: z.string().min(1).max(1024).optional().catch(undefined),
  scope: z.object({ versionId: id, siteId: id, entry: z.discriminatedUnion("kind", [z.object({ kind: z.literal("main") }), z.object({ kind: z.literal("share"), shareId: id })]) }) });

export function readNoticeTarget(library: Library, id: string, signal: AbortSignal): ReturnType<Data["readNoticeTarget"]> {
  return about(signal, async stop => {
    const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
    const { slug, title, scope: { versionId: version, siteId: site, entry }, filePath: file, threadId: thread, messageId: message } = target.parse(await client.notificationTarget(id, { signal: stop }));
    return { target: { slug, title: title || t("Untitled"), version, thread, message, ...(entry.kind === "share" && { link: { id: entry.shareId, site, file } }) } };
  });
}

export async function readNotice(library: Library, what: { id: string } | { through: number }) {
  const { ok } = await answer(new AbortController().signal, async signal => {
    const { status } = await fetchFor(library.id)(`${library.baseUrl}/api/v1/notifications`, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify(what) });
    if (status !== 200) throw new Error("The server did not mark it");
    return {};
  });
  if (ok) markNotice(library.id, "id" in what ? what.id : "", "id" in what ? "read" : what.through);
  return ok;
}

export async function hasUnread(library: Library) {
  const said = await answer(new AbortController().signal, async signal => {
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/notifications?badge=1`, { signal, headers: { accept: "application/json" } });
    return unread.parse(JSON.parse(new TextDecoder().decode(response.status === 200 ? await readBytes(response, 1024) : undefined)));
  });
  if (!said.ok) throw new Error("The server did not say it");
  return said.hasUnread;
}
