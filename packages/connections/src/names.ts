/** A server chooses its own name and those of its people, so a name must not hide or reorder the text around it, or look empty. */
export function cleanName(value: string, limit = 60) {
  // U+2800 is an empty Braille cell. Fillers such as U+3164 are among the characters that fonts leave out.
  if (!/[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(value)) return "";
  return [...value.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim()].slice(0, limit).join("");
}

