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

/** The rest of a word right after a name, which makes another name of it. Some scripts put no space between a name and what follows. */
const REST = /^(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{M}\p{N}_-]*[\p{L}\p{M}\p{N}_]/u;

/** Something `by` characters longer takes the place of what was between `from` and `to`. Mentions before it stay, those after it move, and those it touched go. */
export const moveMentions = (mentions: CommentMention[], from: number, to: number, by: number) =>
  mentions.flatMap(found => found.end <= from ? [found] : found.start >= to ? [shift(by)(found)] : []);

/** Carries mentions over from one text to the next. One whose name became longer goes too. */
export function rebaseMentions(before: string, after: string, mentions: CommentMention[]): CommentMention[] {
  const shorter = Math.min(before.length, after.length);
  // Each as long as it can be: next to equal letters nobody can tell where the change was.
  let head = 0, tail = 0;
  while (head < shorter && before[head] === after[head]) head++;
  while (tail < shorter && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  return mentions.flatMap(found => {
    const grew = found.end <= head && head < found.end + (REST.exec(after.slice(found.end))?.[0].length ?? 0);
    return moveMentions([found], grew ? 0 : head, before.length - tail, after.length - before.length);
  }).filter(isIntact(after));
}

/** The mentions as they count in the trimmed text, which is what the server stores. Where two people have the same place, neither is meant for certain. */
export function normalizedMentions(body: string, mentions: CommentMention[]): CommentMention[] {
  const intact = mentions.filter(isIntact(body));
  return intact.filter((one, at) => !intact.some((other, place) => place !== at && other.start < one.end && one.start < other.end && (place < at || other.userId !== one.userId)))
    .map(shift(body.trimStart().length - body.length));
}
