import type { Command } from "commander";
import { expect, vi } from "vitest";
import { buildProgram, run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { it } from "./workspace.js";

/** Every option that takes a value, with the words that lead to it. */
function* valueOptions(command: Command, path: string[] = []): Generator<string[]> {
  for (const { required, long, short } of command.options) if (required) for (const flag of [long, short]) if (flag) yield [...path, flag];
  for (const child of command.commands) yield* valueOptions(child, [...path, child.name()]);
}

async function reslope(...args: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

it("no option of any command takes the next option as its value", async ({ server }) => {
  const options = [...valueOptions(buildProgram())];
  expect(options.length).toBeGreaterThan(100);
  // Whether the command knows the option does not matter: --tenant belongs to the program, --dry-run to a command.
  for (const words of options) for (const swallowed of ["--json", "--help", "--dry-run", "--policy=secret", "-psecret", "--"]) {
    const { code, out, err } = await reslope(...words, swallowed);
    expect({ code, out }, [...words, swallowed].join(" ")).toEqual({ code: 2, out: "" });
    expect(err, [...words, swallowed].join(" ")).toMatch(/needs a value|argument missing/);
    expect(err).not.toContain("secret");
  }
  expect(server.state.requests).toEqual([]);
});

it("takes any text that is joined to its option, and other text that starts with a dash", async ({ server }) => {
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", server.token("ann@example.com"));
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: process.env.RESLOPE_TOKEN! }).createPaste("<html><body>Tide</body></html>");
  const labels = async (...args: string[]) => {
    expect(await reslope("access", "links", "create", slug, ...args)).toMatchObject({ code: 0 });
    return server.state.shares.at(-1)!.label;
  };
  expect(await labels("--label=--policy=login")).toBe("--policy=login");
  expect(await labels("--label", "First", "--label=--dry-run")).toBe("--dry-run");
  for (const text of ["- one", "-5", "--- two"]) expect(await labels("--label", text)).toBe(text);
  const wrong = await reslope("access", "links", "create", slug, "--mode=--json");
  expect(wrong.code).toBe(2);
  expect(wrong.err).not.toContain("slug:");
});
