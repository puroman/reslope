import { readFileSync } from "node:fs";
import { expect } from "vitest";

const sections = readFileSync(new URL("../../docs/API.md", import.meta.url), "utf8").split(/^#{2,3} /m);

/** One table under the named heading. Fail on a broken row instead of silently dropping a promise. */
function fields(heading: string) {
  const section = sections.find(part => part.startsWith(heading + "\n"));
  const table = section?.split("| Field | Type | What it says |\n| --- | --- | --- |\n")[1];
  if (!table) throw new Error("Missing field table under " + heading);
  return table.split("\n\n")[0].trim().split("\n").map(row => {
    const match = /^\| `([^`]+)` \| ([^|]+) \| [^|]+ \|$/.exec(row);
    if (!match) throw new Error("Invalid field row under " + heading + ": " + row);
    return [match[1], match[2].split(" or ").sort()] as const;
  });
}

/** Every value at a path like `sites[].status.official`. A null parent has no children. */
export function values(at: unknown, [step, ...rest]: string[]): unknown[] {
  if (step === undefined) return [at];
  if (at === null) return [];
  if (at === undefined) return [undefined];
  if (step === "<slug>") return Object.values(at).flatMap(value => values(value, rest));
  const value = (at as Record<string, unknown>)[step.replace("[]", "")];
  if (!step.endsWith("[]")) return values(value, rest);
  if (!Array.isArray(value)) throw new Error("Expected an array at " + step);
  return value.flatMap(item => values(item, rest));
}

export const typeOf = (value: unknown) => value === undefined ? "missing" : value === null ? "null" :
  Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;

/** Require every documented type to occur, and ignore fields the table does not mention. */
export function expectFields(heading: string, answers: unknown[]) {
  const promised = fields(heading);
  for (const [field, types] of promised) {
    const choices = types.every(type => type.startsWith('"'));
    const seen = answers.flatMap(answer => values(answer, field.split("."))).map(value => choices ? JSON.stringify(value) : typeOf(value));
    expect([...new Set(seen)].sort(), heading + ": " + field).toEqual(types);
  }
  return promised;
}
