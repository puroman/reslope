import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { writeStoredConfig, writeToken } from "../src/config.js";
import { LINK_FILE } from "../src/link.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

function connected(server: FakeServer) {
  writeStoredConfig({ baseUrl: server.url });
  writeToken(server.url, server.token());
  return async (status: number, ...args: string[]) => {
    const output: string[] = [], errors: string[] = [];
    const code = await run(["--json", ...args], { out: line => output.push(line), err: line => errors.push(line), stdin: async () => "", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
    expect(code, errors.join("\n")).toBe(status);
    return { json: () => JSON.parse(output.at(-1)!), error: errors.join("\n") };
  };
}

const site = (dir: string, body: string) => {
  put(dir, "index.html", `<html><body>${body}</body></html>`);
  put(dir, "style.css", "body {}");
  return dir;
};
const link = (dir: string) => JSON.parse(readFileSync(join(dir, LINK_FILE), "utf8"));
const latest = (server: FakeServer, slug: string) => server.state.sites.get(slug)!.versions.at(-1)!;

it("publishes a folder once and pushes later changes as new versions of the same artifact", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const first = (await cli(0, "push", folder, "--title", "Tides")).json();
  expect(first).toMatchObject({ created: true });
  expect(link(folder)).toEqual({ base: server.url, slug: first.slug, versionId: first.versionId, kind: first.kind });
  expect(Object.keys(latest(server, first.slug).files)).not.toContain(LINK_FILE);

  site(folder, "Final");
  const second = (await cli(0, "push", folder)).json();
  expect(second).toMatchObject({ created: false, slug: first.slug });
  expect(second.versionId).not.toBe(first.versionId);
  expect(link(folder).versionId).toBe(second.versionId);
});

it("pulls an artifact into a linked folder that pushes back to it", async ({ dir, server }) => {
  const cli = connected(server);
  const { slug } = (await cli(0, "push", site(join(dir, "source"), "Tides"))).json();
  const copy = join(dir, "copy");
  expect((await cli(0, "pull", slug, copy)).json()).toMatchObject({ slug, dir: copy });
  expect(readFileSync(join(copy, "index.html"), "utf8")).toContain("Tides");
  expect(link(copy)).toMatchObject({ slug, versionId: latest(server, slug).id });

  put(copy, "index.html", "<html><body>Edited</body></html>");
  expect((await cli(0, "push", copy)).json()).toMatchObject({ created: false, slug });
});

it("refuses to overwrite a newer version and keeps the link unchanged", async ({ dir, server }) => {
  const cli = connected(server), mine = site(join(dir, "mine"), "Mine");
  const { slug, versionId } = (await cli(0, "push", mine)).json();
  await cli(0, "pull", slug, join(dir, "theirs"));
  put(join(dir, "theirs"), "index.html", "<html><body>Theirs</body></html>");
  await cli(0, "push", join(dir, "theirs"));

  put(mine, "index.html", "<html><body>Mine again</body></html>");
  expect((await cli(4, "push", mine)).error).toMatch(/newer version/);
  expect(link(mine).versionId).toBe(versionId);
});

it("refuses a folder linked to another server and a non-empty pull target", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "elsewhere"), "Tides");
  put(folder, LINK_FILE, JSON.stringify({ base: "https://other.example.test", slug: "x", versionId: "v" }));
  expect((await cli(2, "push", folder)).error).toMatch(/other\.example\.test/);
  const { slug } = (await cli(0, "push", site(join(dir, "fresh"), "Tides"))).json();
  expect((await cli(1, "pull", slug, folder)).error).toMatch(/not empty/);
});
