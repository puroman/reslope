import { expect } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { writeStoredConfig, writeToken } from "../src/config.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

function connected(server: FakeServer) {
  writeStoredConfig({ baseUrl: server.url });
  writeToken(server.url, server.token());
  const command = async (status: number, ...args: string[]) => {
    const output: string[] = [], errors: string[] = [];
    const code = await run(args, { out: line => output.push(line), err: line => errors.push(line), stdin: async () => "<p>Tide</p>", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
    expect(code, errors.join("\n")).toBe(status);
    return { text: output.join("\n"), error: errors.join("\n"), json: () => JSON.parse(output.at(-1)!) };
  };
  return { command, json: async (...args: string[]) => (await command(0, "--json", ...args)).json() };
}

it("lists, restores and designates versions under one command", async ({ dir, server }) => {
  const { command, json } = connected(server);
  put(dir, "index.html", "<p>First</p>");
  const { slug, versionId: first } = await json("push", dir);
  put(dir, "index.html", "<p>Second</p>");
  const { versionId: second } = await json("push", dir);
  const listed = await json("versions", "list", slug);
  expect(listed.currentVersionId).toBe(second);
  expect(listed.versions.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining([first, second]));
  expect(await json("versions", slug)).toEqual(listed);

  const restored = await json("versions", "restore", slug, first);
  expect((await json("versions", slug)).currentVersionId).toBe(restored.versionId);

  expect((await json("versions", "official", slug, first)).officialVersionId).toBe(first);
  expect((await command(0, "versions", slug)).text).toMatch(new RegExp(`^${first}\\t.*official`, "m"));
  expect((await json("versions", "official", slug, "--clear")).officialVersionId).toBeNull();
  expect((await command(2, "versions", "official", slug)).error).toMatch(/--clear/);
});

it("changes access and manages independent links under one command", async ({ server }) => {
  const { command, json } = connected(server);
  const { slug } = await json("publish", "-");
  expect((await json("access", slug)).visibility).toBe("private");
  expect((await json("access", slug, "unlisted")).visibility).toBe("unlisted");
  await json("access", "links", "create", slug, "--policy", "login");
  expect(server.state.shares).toHaveLength(1);
  await json("access", "links", "revoke", slug, server.state.shares[0].token);
  expect(server.state.shares).toHaveLength(0);
  expect((await command(2, "access", slug, "everyone")).error).toMatch(/private, team, unlisted or public/);
});

it("shows the text outline as outline and keeps ls as a hidden alias", async ({ server }) => {
  const { json } = connected(server);
  const { slug } = await json("publish", "-");
  expect(await json("outline", slug)).toEqual(await json("ls", slug));
});

it("sets title, description and tags in one command and reports a failed field", async ({ server }) => {
  const { command, json } = connected(server);
  const { slug } = await json("publish", "-");
  const changed = await json("set", slug, "--title", "Tide chart", "--description", "Weekly tides", "--tags", "project:coast, type:report");
  expect(changed).toMatchObject({ title: "Tide chart", description: "Weekly tides", tags: ["project:coast", "type:report"], failures: [] });
  expect((await json("set", slug, "--tags", "", "--description", "")).tags).toEqual([]);
  expect(server.state.sites.get(slug)!.description).toBeNull();

  const partial = await command(5, "set", slug, "--title", "Renamed", "--folder", "fld_missing");
  expect(partial.error).toMatch(/folder: .*The others were saved/s);
  expect(server.state.sites.get(slug)!.title).toBe("Renamed");
  expect((await command(2, "set", slug)).error).toMatch(/at least one/);
});
