import type { CommentAnchor, CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Locale, Translator } from "@reslope/contracts/i18n";
import type { Draft } from "./core/drafts";
import { pinOf } from "./core/overview";
import { relTime } from "../rel-time";
import { commentTextParts } from "./core/format";

export function commentQuote(text: string, length = 30) {
  const line = text.trim().replace(/\s+/g, " ");
  let remaining = length;
  for (const { index } of new Intl.Segmenter().segment(line)) {
    if (remaining-- === 0) return line.slice(0, index) + "…";
  }
  return line;
}

type Quote = { exact: string; end?: string };
/** The words a comment is about. Of a long passage only its beginning and its end are kept. */
export const quoteText = (quote: Quote | undefined) => quote && [quote.exact, quote.end].filter(Boolean).join(" … ");

/** Letters of East Asian scripts and emoji take the room of two others. */
const room = (letter: string) => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]|\p{Extended_Pictographic}/u.test(letter) ? 2 : 1;
/** One line each at the width of a card. */
const BEGINNING = 40, ENDING = 32;
/** The last words of a text that is too long for two lines, or null when all of it fits. */
export function lastWords(text: string) {
  const letters = [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);
  if (letters.reduce((sum, letter) => sum + room(letter), 0) <= BEGINNING + ENDING) return null;
  let at = letters.length, left = ENDING;
  while (at > 0 && (left -= room(letters[at - 1]!)) >= 0) at--;
  const end = letters.slice(at).join(""), word = letters[at - 1] === " " ? 0 : end.indexOf(" ") + 1;
  // A whole first word, unless that would leave next to nothing.
  return "… " + (word < end.length / 2 ? end.slice(word) : end).trimStart();
}

const pageLabel = (anchor: CommentAnchor, t: Translator) => anchor.kind === "pdf" ? t("Page {page}", { page: anchor.page }) : null;
export const commentAnchorSource = (anchor: CommentAnchor, t: Translator) =>
  [anchor.filePath, pageLabel(anchor, t)].filter(Boolean).join(" · ");

export function commentAnchorLabel(anchor: CommentAnchor, excerpt: string | null | undefined, t: Translator, length?: number) {
  const quote = excerpt && commentQuote(excerpt, length);
  if (anchor.kind === "document") return t("Whole page");
  // The stored file has no words that a script of the page wrote. Those come from the page as its reader saw it.
  const words = anchor.kind === "html" && commentQuote(quoteText(anchor.quote) ?? "", length);
  return quote || words || (pageLabel(anchor, t) ?? (anchor.kind === "html" ? t("Part of the page") : anchor.filePath));
}

/** Somebody else had answered before this text was changed, so the answer may stand below other words than it was written for. */
export const editedAfterReply = ({ authorUserId, createdAt, editedAt }: CommentMessage, messages: CommentMessage[]) => editedAt !== null
  && messages.some(reply => reply.authorUserId !== authorUserId && reply.createdAt >= createdAt && reply.createdAt < editedAt && reply.content.state === "visible");

const DAY = 86_400_000;
/** When something happened, said the same way on every comment screen. `inside`: in the middle of a sentence. */
export function timeAgo(time: number, t: Translator, locale: Locale, inside = false, now = Date.now()) {
  if (now - time <= 29 * DAY) {
    const ago = relTime(time, t, locale, now);
    return inside && ago === t("Just now") ? t("just now") : ago;
  }
  const date = new Date(time), sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(locale, { day: "numeric", month: "short", year: sameYear ? undefined : "numeric" });
}

/** What a comment says without its formatting marks. */
export function commentText(message: Pick<CommentMessage, "content"> | undefined, t: Translator) {
  const content = message?.content;
  if (content?.state !== "visible") return t("This comment was deleted.");
  if (!content.body) return t("Image attachment");
  return content.format === "lightweight" ? commentTextParts(content.body).map(part => part.text).join("") : content.body;
}
export const repliesLabel = ({ replies, more }: { replies: number; more: boolean }, t: Translator) =>
  replies === 1 && !more ? t("1 reply") : t("{n} replies", { n: more ? `${replies}+` : replies });
export const repliesOf = (detail: CommentThreadDetail, t: Translator) => repliesLabel(pinOf(detail), t);

/** The beginning of a text that was not sent, in one line. */
export const draftText = (draft: Pick<Draft, "body">, t: Translator) => draft.body.trim().replace(/\s+/g, " ").slice(0, 80) || t("Image attachment");
