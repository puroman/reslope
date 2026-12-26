/** One stretch of a comment. `start` is where its text begins in the stored body. */
export type CommentTextPart = { text: string; start: number } & ({ kind: "text" | "code" } | { kind: "link"; href: string });

// The groups have no names: Hermes, which runs the phone app, leaves `groups` out of what `matchAll` gives.
const MARKUP = /`([^`\n]+)`|\[([^\]\n]+)\]\(((?:[^\s<>`()]|\([^\s<>`()]*\))+)\)|https?:\/\/[^\s<>`]+/g;

/** Keep the whole bare address for validation, including any user info. Only trim punctuation at the end. */
function bareAddress(mark: string) {
  let depth = 0, end = 0;
  for (let i = 0; i < mark.length; i++) {
    const char = mark[i];
    if (char === ")" && !depth) continue;
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (!/[.,!?;:'"，。！？；：）]/.test(char)) end = i + 1;
  }
  return mark.slice(0, end);
}

/** The address to open, or null when it is no plain web address. */
export function safeCommentLink(value: string): string | null {
  if (/[\p{Cc} ]/u.test(value) || !URL.canParse(value)) return null;
  const { protocol, username, password, href } = new URL(value);
  return /^https?:$/.test(protocol) && !username && !password ? href : null;
}

/** Splits a comment into its code, its links and the text around them. Everything else in it stays as it was typed. */
export function commentTextParts(body: string): CommentTextPart[] {
  const parts: CommentTextPart[] = [];
  let done = 0;
  const textUpTo = (end: number) => { if (end > done) parts.push({ kind: "text", text: body.slice(done, end), start: done }); };
  for (const { index, 0: mark, 1: code, 2: label, 3: target } of body.matchAll(MARKUP)) {
    const address = target ?? bareAddress(mark);
    const href = code ? null : safeCommentLink(address);
    if (!code && !href) continue;
    textUpTo(index);
    const inside = code ?? label;
    const place = inside ? { text: inside, start: index + 1 } : { text: address, start: index };
    parts.push(href ? { kind: "link", href, ...place } : { kind: "code", ...place });
    done = index + (inside ? mark : address).length;
  }
  textUpTo(body.length);
  return parts;
}
