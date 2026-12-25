/** What the options of several commands share. */
import { InvalidArgumentError, type Command } from "commander";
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

const readers = new WeakSet<Command>();
/** Marks a command that changes nothing on the server and nothing that is kept here; it may write the file it is asked for. Without the mark, `help --json` says that it changes something. */
export function reads(command: Command) { readers.add(command); return command; }
export const changes = (command: Command) => !readers.has(command);
