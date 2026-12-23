export function CommentHighlight({ text, query }: { text: string; query?: string }) {
  const literal = query?.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!literal) return <>{text}</>;
  // Capturing the separator retains each match with the spelling from the message.
  const parts = text.split(new RegExp(`(${literal})`, "iu"));
  return <>{parts.map((part, i) => i % 2 === 0 ? part : <mark key={i} className="comment-match rounded-sm bg-(--color-accent-subtle) text-foreground">{part}</mark>)}</>;
}
