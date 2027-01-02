import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { member } from "../remote-mcp/session";

const path = "tides/dock";
async function tides() {
  const owner = await member("author");
  const { slug } = await owner.ok("publish", { html: "<p>Tides</p>", capabilities: { db: {} }, visibility: "public" });
  const first = await owner.ok("data_write", { slug, action: "set", path, data: { height: 4 } });
  await owner.ok("data_write", { slug, action: "set", path, data: { height: 9 }, if_version: first.writes[0].version });
  return { owner, slug };
}

it("finds an earlier data state and restores it through MCP", async () => {
  const { owner, slug } = await tides();
  const history = await owner.ok("data_history", { slug, action: "snapshots" });
  expect(history).toMatchObject({ generation: 2, snapshots: [{ generation: 2 }, { generation: 1 }] });
  const { document } = await owner.ok("data_read", { slug, action: "get", path });
  expect(await owner.ok("data_history", { slug, action: "freshness" })).toEqual({ updatedAt: document.updated_at });

  const restore = { slug, generation: 1, if_generation: history.generation };
  expect(await owner.ok("data_restore", restore)).toMatchObject({ generation: 3, restored_from: 1 });
  expect((await owner.ok("data_read", { slug, action: "get", path })).document.data).toEqual({ height: 4 });
  expect(await owner.refused("data_restore", restore)).toMatchObject({ code: "conflict" });
  expect((await owner.ok("data_history", { slug, action: "snapshots" })).generation).toBe(3);
});

it("exports data in parts and refuses to join parts of different data", async () => {
  const { owner, slug } = await tides();
  const parts: Buffer[] = [];
  let part = await owner.ok("data_export", { slug, length: 5000 });
  const { sha256, total } = part;
  for (;;) {
    parts.push(Buffer.from(part.base64, "base64"));
    if (part.done) break;
    part = await owner.ok("data_export", { slug, length: 5000, offset: part.nextOffset, sha256 });
  }
  expect(parts.length).toBeGreaterThan(1);
  const bytes = Buffer.concat(parts);
  expect(bytes.length).toBe(total);
  const directory = mkdtempSync(join(tmpdir(), "mcp-data-export-"));
  try {
    const filename = join(directory, "export.sqlite");
    writeFileSync(filename, bytes);
    const db = new DatabaseSync(filename, { readOnly: true });
    try { expect(db.prepare("SELECT COUNT(*) AS n FROM docs").get()).toEqual({ n: 1 }); } finally { db.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }

  const json = await owner.ok("data_export", { slug, format: "json", collection: "tides" });
  expect(json).toMatchObject({ contentType: "application/json", done: true, dataTrust: "untrusted" });
  expect(JSON.parse(Buffer.from(json.base64, "base64").toString()).documents).toMatchObject([{ path, data: { height: 9 } }]);

  await owner.ok("data_write", { slug, action: "set", path: "tides/pier", data: { height: 2 } });
  expect(await owner.refused("data_export", { slug, offset: 5000, sha256 })).toMatchObject({ code: "conflict" });
  await owner.refused("data_export", { slug, offset: 5000 });
});

it("limits history, export and restore to data managers and leaves the data unchanged", async () => {
  const { owner, slug } = await tides();
  const reader = await member("reader");
  const restore = { slug, generation: 1, if_generation: 2 };
  expect((await reader.ok("data_history", { slug, action: "freshness" })).updatedAt).toEqual(expect.any(Number));
  for (const [tool, args] of [["data_history", { slug, action: "snapshots" }], ["data_export", { slug }], ["data_restore", restore]] as const) {
    expect(await reader.refused(tool, args)).toMatchObject({ code: "not_granted" });
  }
  expect((await owner.ok("data_history", { slug, action: "snapshots" })).generation).toBe(2);
});
