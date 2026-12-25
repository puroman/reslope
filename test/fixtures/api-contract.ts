import { readFileSync } from "node:fs";
import { expect } from "vitest";

const api = readFileSync(new URL("../../docs/API.md", import.meta.url), "utf8");
const sections = api.split(/^#{2,3} /m);

/** Expand a row like "GET, POST /api/v1/artifacts" into one address per method. */
export function listedAddresses(heading?: string) {
  const text = heading ? api.split(/^## /m).find(part => part.startsWith(heading + "\n")) : api;
  if (!text) throw new Error("Missing API section: " + heading);
  return [...text.matchAll(/^(?:\| |- )`([A-Z, ]+) (\/\S+)`/gm)]
    .flatMap(([, verbs, path]) => verbs.split(", ").map(verb => verb + " " + path));
}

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
  const promised = fields(heading), nullable = new Set(promised.filter(([, types]) => types.includes("null")).map(([field]) => field));
  for (const [field, types] of promised) {
    const steps = field.split(".");
    for (let n = 1; n < steps.length; n++) {
      const parent = steps.slice(0, n).join(".");
      if (!nullable.has(parent)) expect(answers.flatMap(answer => values(answer, steps.slice(0, n))), heading + ": " + parent).not.toContain(null);
    }
    const choices = types.every(type => type.startsWith('"'));
    const seen = answers.flatMap(answer => values(answer, field.split("."))).map(value => choices ? JSON.stringify(value) : typeOf(value));
    expect([...new Set(seen)].sort(), heading + ": " + field).toEqual(types);
  }
  return promised;
}
