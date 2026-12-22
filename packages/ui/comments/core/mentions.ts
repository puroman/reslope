const NAME_START = /@([^\s@]{0,50})$/u;
const WORD_END = /[\p{L}\p{N}_@.+-]$/u;
/** These scripts put no space before a name. */
const UNSPACED_END = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u;

/** The name that is being typed right before the caret, or null. An address such as ada@example is no mention. */
export function typedMention(body: string, caret: number) {
  const before = body.slice(0, caret), name = NAME_START.exec(before);
  if (!name) return null;
  const lead = before.slice(0, name.index);
  return WORD_END.test(lead) && !UNSPACED_END.test(lead) ? null : { from: name.index, query: name[1] };
}
