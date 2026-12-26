import { Fragment } from "react";
import type { CommentMention } from "@reslope/contracts/discussions/mention-types";
import { smallText } from "../design/overlay";
import { cn } from "../cn";
import { CommentHighlight } from "./comment-highlight";
import { commentTextParts, type CommentTextPart } from "./core/format";

type Reading = { mentions?: CommentMention[]; query?: string };

/** A comment as people read it. Older comments have no format, and their marks are ordinary characters. */
export function CommentBody({ body, format, ...reading }: Reading & { body: string; format?: "plain" | "lightweight" }) {
  const parts: CommentTextPart[] = format === "lightweight" ? commentTextParts(body) : [{ kind: "text", text: body, start: 0 }];
  return parts.map(part => {
    const words = <Words {...part} {...reading} />;
    if (part.kind === "code") return <code key={part.start} className={cn("rounded-sm bg-muted px-1 font-mono", smallText)}>{words}</code>;
    if (part.kind === "link") return <a key={part.start} className="underline underline-offset-3" href={part.href} target="_blank" rel="noopener noreferrer">{words}</a>;
    return <span key={part.start}>{words}</span>;
  });
}

/** Marks the people named in a stretch of text. A mention whose name is not in its place is left as text. */
function Words({ text, start, mentions = [], query }: Reading & { text: string; start: number }) {
  const named = mentions.filter(mention => mention.start >= start && text.slice(mention.start - start, mention.end - start) === "@" + mention.label)
    .sort((a, b) => a.start - b.start);
  const between = (from = start, to = start + text.length) => <CommentHighlight text={text.slice(from - start, to - start)} query={query} />;
  return <>
    {named.map((mention, index) => <Fragment key={mention.start}>
      {between(named[index - 1]?.end, mention.start)}
      <span className="comment-mention font-medium text-[color-mix(in_oklch,var(--ring)_60%,var(--foreground))]">{between(mention.start, mention.end)}</span>
    </Fragment>)}
    {between(named.at(-1)?.end)}
  </>;
}
