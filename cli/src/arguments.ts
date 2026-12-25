/** What the options of several commands share. */
import { InvalidArgumentError } from "commander";
import { t } from "./i18n.js";

/** One word for a POSIX shell. */
export const quote = (word: string) => /^[\w@.+:/-]+$/.test(word) ? word : "'" + word.replaceAll("'", "'\\''") + "'";

export function range(max: number, message: string) {
  return (value: string) => {
    const n = Number(value);
    if (Number.isInteger(n) && n >= 1 && n <= max) return n;
    throw new InvalidArgumentError(t(message));
  };
}
