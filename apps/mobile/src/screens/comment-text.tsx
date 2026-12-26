import type { CommentMessage } from "@reslope/contracts/discussions/contracts";
import { commentTextParts, safeCommentLink, type CommentTextPart } from "@reslope/ui/comments/core/format";
import { Platform, Text } from "react-native";
import { t } from "@/i18n";

type Said = Extract<CommentMessage["content"], { state: "visible" }>;

const partsOf = ({ body, format }: Said): CommentTextPart[] => format === "lightweight" ? commentTextParts(body) : [{ kind: "text", text: body, start: 0 }];

/** What a comment says, without the marks for links and code. */
export const plainText = (content: CommentMessage["content"]) =>
  content.state === "visible" ? partsOf(content).map(({ text }) => text).join("") : t("This comment was deleted.");

/** An address stands there as it was typed only if it begins with the host that opens. Otherwise letters could pass for others, so it
    stands there as the browser takes it, with `xn--`. */
function shownAddress(text: string, href: string) {
  const { protocol, host } = new URL(href);
  return safeCommentLink(text) === href && !text.toLowerCase().startsWith(`${protocol}//${host}`) ? href : text;
}

/** The same with the people named in it in color. A mention whose name is not in its place is left as text. It goes into a `Text`.
    With `onLink` its links can be tapped and code looks like code. */
export function CommentText({ content, onLink }: { content: Said; onLink?: (href: string) => void }) {
  const mentions = [...content.mentions ?? []].sort((a, b) => a.start - b.start);
  return partsOf(content).map(part => {
    const { text, start } = part, pieces = [];
    let done = 0;
    for (const { label, start: from } of mentions) {
      const at = from - start, name = `@${label}`;
      if (at < done || !text.startsWith(name, at)) continue;
      pieces.push(text.slice(done, at), <Text key={from} className="font-medium text-accent-text">{name}</Text>);
      done = at + name.length;
    }
    pieces.push(text.slice(done));
    const shown = part.kind === "link" && shownAddress(text, part.href);
    if (onLink && part.kind === "link") return <Text key={start} accessibilityRole="link" onPress={() => onLink(part.href)} className="text-foreground underline">{shown === text ? pieces : shown}</Text>;
    return <Text key={start} className={onLink && part.kind === "code" ? "bg-bg-active" : ""} style={onLink && part.kind === "code" && { fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}>{pieces}</Text>;
  });
}
