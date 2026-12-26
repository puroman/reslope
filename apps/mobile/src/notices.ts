import { cleanName } from "@reslope/connections/names";
import { z } from "zod";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { answer } from "@/artifacts";
import type { Data, Library, Notice, NoticesAfter } from "@/data";
import { t } from "@/i18n";

/** The server sends 30 at a time, each with at most 240 characters of its text. */
const answerSize = 1024 * 1024;
const longestTitle = 500, longestExcerpt = 240;

// What a server says, as far as the app reads it. Names and texts are other people's.
const id = z.string().regex(/^[\w-]{1,200}$/), time = z.number().int().nonnegative(), yes = z.boolean().catch(false);
const text = (limit: number) => z.string().nullish().catch(null).transform(said => cleanName(said ?? "", limit));
const notice = z.object({
  id, createdAt: time, readAt: time.nullable(), available: z.literal(true), mentioned: yes, agent: yes, shared: yes,
  author: text(60), shareLabel: text(60), excerpt: text(longestExcerpt), siteTitle: text(longestTitle),
}).transform(({ readAt, author, shareLabel, siteTitle, shared, id, createdAt, mentioned, agent, excerpt }): Notice => ({
  id, createdAt, mentioned, agent, excerpt, read: readAt !== null, author: author || undefined, title: siteTitle || t("Untitled"),
  ...(shared && { shared: { name: shareLabel || undefined } }),
}));
const page = z.object({ items: z.array(z.unknown()), nextCursor: z.object({ time, id }).nullable() });

/** One that cannot be read, or that this person may no longer open, says nothing. It is left out, and the others stay. */
export function readNotices(library: Library, after: NoticesAfter | undefined, signal: AbortSignal): ReturnType<Data["readNotices"]> {
  return answer(signal, async stop => {
    const query = after ? `?${new URLSearchParams({ before: `${after.time}`, id: after.id })}` : "";
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/notifications${query}`, { signal: stop, headers: { accept: "application/json" } });
    const bytes = response.status === 200 ? await readBytes(response, answerSize) : undefined, { items, nextCursor } = page.parse(JSON.parse(new TextDecoder().decode(bytes)));
    return { items: items.flatMap(each => notice.safeParse(each).data ?? []), next: nextCursor ?? undefined };
  });
}
