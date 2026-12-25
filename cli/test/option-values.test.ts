import type { Command } from "commander";
import { expect } from "vitest";
import { buildProgram, run } from "../src/cli.js";
import { it } from "./workspace.js";

/** Every option that takes a value, with the words that lead to it. */
function* valueOptions(command: Command, path: string[] = []): Generator<string[]> {
  for (const { required, long, short } of command.options) if (required) for (const flag of [long, short]) if (flag) yield [...path, flag];
  for (const child of command.commands) yield* valueOptions(child, [...path, child.name()]);
}

it("no option of any command takes the next option as its value", async ({ server }) => {
  const options = [...valueOptions(buildProgram())];
  expect(options.length).toBeGreaterThan(100);
  for (const words of options) for (const swallowed of ["--json", "--help"]) {
    const out: string[] = [], err: string[] = [];
    const code = await run([...words, swallowed], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
    expect({ code, out }, words.join(" ")).toEqual({ code: 2, out: [] });
    expect(err.join("\n"), words.join(" ")).toMatch(/needs a value|argument missing/);
  }
  expect(server.state.requests).toEqual([]);
});
