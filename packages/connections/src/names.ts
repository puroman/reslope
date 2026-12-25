/** A server chooses its own name and those of its people, so a name must not hide or reorder the text around it, or look empty. */
export function cleanName(value: string, limit = 60) {
  // Persian, Sinhala and some emoji need the two joiners. A name of millions of characters would be too much for the pattern.
  const spaced = value.slice(0, 10_000).replace(/(?:(?![\u200c\u200d])[\p{C}\p{Zl}\p{Zp}\s])+/gu, " ").trim();
  // Marks above, below and around a letter pile up, and with more of them a name would cover the line next to it. Five are enough for Hebrew and Tibetan. Marks beside a letter, as in Burmese, take their own place.
  const plain = spaced.replace(/([\p{Mn}\p{Me}](?:[\u200c\u200d]*[\p{Mn}\p{Me}]){4})(?:[\u200c\u200d]*[\p{Mn}\p{Me}])+/gu, "$1");
  const name = [...plain].slice(0, limit).join("");
  // U+2800 is an empty Braille cell. Fillers such as U+3164 are among the characters that fonts leave out.
  return /[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(name) ? name : "";
}
