import type { Command } from "commander";
import { expect, vi } from "vitest";
import { buildProgram, run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { it, put } from "./workspace.js";

async function reslope(...args: string[]) {
  const out: string[] = [], err: string[] = [], sent: string[] = [];
  const send = (async (input: string, init: RequestInit) => { sent.push(init.method + " " + new URL(input).pathname); return fetch(input, init); }) as typeof fetch;
  const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  return { code, out: out.join("\n"), err: err.join("\n"), sent };
}
interface Row { command: string; description: string; arguments: { name: string; required: boolean }[]; options: { name: string }[]; changes: boolean; asks: boolean; power: string | null }
async function help(...words: string[]) {
  const { code, out, err } = await reslope("help", "--json", ...words);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  return JSON.parse(out) as { version: string; options: { name: string }[]; exitCodes: Record<string, number>; commands: Row[] };
}

it("lists every command that runs, with one line about it, and needs no server", async ({ dir }) => {
  put(dir, "profile/accounts.json", "not JSON");
  const { version, options, exitCodes, commands } = await help(), names: string[] = [];
  (function visit(parent: Command, path: string) {
    for (const command of parent.createHelp().visibleCommands(parent)) {
      const name = path + command.name();
      if ((command as unknown as { _actionHandler: unknown })._actionHandler) names.push(name);
      visit(command, name + " ");
    }
  })(buildProgram(), "");
  expect(commands.map(row => row.command)).toEqual(names);
  expect(commands.filter(row => !row.description || row.description.includes("\n")).map(row => row.command)).toEqual([]);
  expect(version).toMatch(/^\d/);
  expect(options.map(row => row.name)).toEqual(expect.arrayContaining(["--base", "--account", "--json"]));
  expect(exitCodes).toEqual({ done: 0, failed: 1, usage: 2, signIn: 3, changed: 4, partly: 5, differences: 6 });
});

it("describes one command, a group and a hidden name in the same way", async () => {
  const [one, ...none] = (await help("setup", "agent")).commands;
  expect(none).toEqual([]);
  expect(one).toMatchObject({ command: "setup agent", changes: true, asks: false, power: null, arguments: [{ name: "agent", required: false, choices: ["claude", "codex", "agents", "cursor"] }] });
  expect(one.options).toContainEqual({ name: "--out", value: "<dir>", required: false, description: "write them into this folder instead" });
  expect((await help("data", "import")).commands[0].options).toContainEqual(expect.objectContaining({ name: "--id-field", required: true }));
  expect((await help("data", "export")).commands[0].options).toContainEqual(expect.objectContaining({ name: "--format", choices: ["sqlite", "json"], default: "sqlite" }));
  expect((await help("access", "links")).commands.map(row => row.command)).toEqual(["access links list", "access links revoke", "access links create", "access links update"]);
  expect((await help("rename")).commands).toMatchObject([{ command: "rename", changes: false }]);
  const text = await reslope("help", "access", "links", "create");
  expect(text).toEqual(await reslope("access", "links", "create", "--help"));
  expect(await reslope("help", "comments", "nothing", "--json")).toMatchObject({ code: 2, out: "", err: expect.stringContaining('"next":"reslope help"') });
});

it("names the power that the command then asks for", async ({ server }) => {
  const { writeStoredConfig, writeToken } = await import("../src/config.js");
  writeStoredConfig({ baseUrl: server.url });
  writeToken(server.url, server.token());
  const words: Record<string, string> = { "user": "ann@example.com", "person": "ann@example.com", "file": "server.yaml", "setting...": "createPolicy=login" };
  const powered = (await help()).commands.filter(row => row.power);
  expect(powered.length).toBeGreaterThan(35);
  const asked: Record<string, string | undefined> = {};
  for (const row of powered.filter(({ command }) => /^(workspace (?!list|defaults set|create|members set)|tokens|apps|admin (status|log|users list|export))/.test(command))) {
    const args = row.arguments.filter(argument => argument.required).map(({ name }) => words[name] ?? "init");
    const { err } = await reslope(...row.command.split(" "), ...args, ...row.asks ? ["--yes"] : [], "--json");
    asked[row.command] = /--allow ([a-z-]+)/.exec(JSON.parse(err).error.next)?.[1];
  }
  expect(Object.keys(asked).length).toBeGreaterThan(12);
  expect(asked).toEqual(Object.fromEntries(powered.filter(row => row.command in asked).map(row => [row.command, row.power])));
  vi.stubEnv("RESLOPE_URL", undefined);
});

it("describes the extra approval only for managing workspace templates", async () => {
  const { commands } = await help("templates");
  const row = (action: string) => commands.find(item => item.command === "templates " + action);
  expect(row("search")).toMatchObject({ changes: false, power: null });
  expect(row("search")).not.toHaveProperty("powerWhen");
  expect(row("save")).toMatchObject({ changes: true, power: null, powerWhen: { option: "--scope", value: "workspace", power: "workspaces" } });
  expect(row("save")?.options).toContainEqual(expect.objectContaining({ name: "--confirm-files", required: true }));
  expect(row("delete")).toMatchObject({ changes: true, asks: true });
});
