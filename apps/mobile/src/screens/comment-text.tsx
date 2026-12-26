import type { CommentMessage } from "@reslope/contracts/discussions/contracts";
import { commentTextParts, type CommentTextPart } from "@reslope/ui/comments/core/format";
import { Text } from "react-native";
import { t } from "@/i18n";

type Said = Extract<CommentMessage["content"], { state: "visible" }>;

const partsOf = ({ body, format }: Said): CommentTextPart[] => format === "lightweight" ? commentTextParts(body) : [{ kind: "text", text: body, start: 0 }];

/** What a comment says, without the marks for links and code. */
export const plainText = (content: CommentMessage["content"]) =>
  content.state === "visible" ? partsOf(content).map(({ text }) => text).join("") : t("This comment was deleted.");

/** The same with the people named in it in color. A mention whose name is not in its place is left as text. It goes into a `Text`. */
export function CommentText({ content }: { content: Said }) {
  const mentions = [...content.mentions ?? []].sort((a, b) => a.start - b.start);
  return partsOf(content).flatMap(({ text, start }) => {
    const pieces = [];
    let done = 0;
    for (const { label, start: from, end } of mentions) {
      const [at, to] = [from - start, end - start];
      if (at < done || text.slice(at, to) !== `@${label}`) continue;
      pieces.push(text.slice(done, at), <Text key={from} className="font-medium text-accent-text">{text.slice(at, to)}</Text>);
      done = to;
    }
    return [...pieces, text.slice(done)];
  });
}
