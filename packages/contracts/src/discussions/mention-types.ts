import { z } from "zod";

export const MENTION_CANDIDATE_LIMIT = 20;
export interface MentionCandidatePage { items: { userId: string; label: string }[]; truncated: boolean }

/** A person named in a comment. `start` and `end` enclose "@" and the label, counted as JavaScript counts a string. */
const mention = z.strictObject({
  userId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  label: z.string().min(1).max(100),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
});
export const mentionsSchema = z.array(mention).max(20);
export type CommentMention = z.infer<typeof mention>;

const isIntact = (body: string) => ({ start, end, label }: CommentMention) => body.slice(start, end) === "@" + label;
const shift = (by: number) => (found: CommentMention) => ({ ...found, start: found.start + by, end: found.end + by });

/** Carries mentions over from one text to the next. Those before the edited part stay, those after it move, and those it touched go. */
export function rebaseMentions(before: string, after: string, mentions: CommentMention[]): CommentMention[] {
  const shorter = Math.min(before.length, after.length);
  let head = 0, tail = 0;
  while (head < shorter && before[head] === after[head]) head++;
  while (tail < shorter - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  const kept = mentions.filter(({ end }) => end <= head);
  const moved = mentions.filter(({ start, end }) => end > head && start >= before.length - tail).map(shift(after.length - before.length));
  return [...kept, ...moved].filter(isIntact(after));
}

/** The mentions as they count in the trimmed text, which is what the server stores. */
export function normalizedMentions(body: string, mentions: CommentMention[]): CommentMention[] {
  return mentions.filter(isIntact(body)).map(shift(body.trimStart().length - body.length));
}
