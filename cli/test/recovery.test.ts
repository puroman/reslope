import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import { expect, vi } from "vitest";
import { extractZip, preflightTree, zipFiles } from "../src/archive.js";
import { ReslopeClient } from "../src/client.js";
import { recovery } from "../src/recovery.js";
import { it, put } from "./workspace.js";

function resume(token = "ahp_station") {
  const client = new ReslopeClient({ baseUrl: "https://station.example.test", token,
    fetch: async () => Response.json({ user: { id: "surveyor" } }) });
  return recovery(client, [], {});
}
async function committedId(token?: string) {
  const active = await resume(token);
  try { return active.journal.id; } finally { await active.release(); }
}

function priorOwner(dir: string, journal: string, pid: number) {
  const lock = join(dir, "profile", "uploads", journal + ".json.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid, nonce: "previous", birth: "earlier boot" }));
}
function signal(code: string): never {
  throw Object.assign(new Error(code), { code });
}

for (const denied of [false, true]) {
  const probe = denied ? "permission denied" : "process visible";
  it("protects a live publication with " + probe, async ({ dir }) => {
    const active = await resume();
    try {
      if (denied) vi.spyOn(process, "kill").mockImplementation(() => signal("EPERM"));
      await expect(resume()).rejects.toThrow("already running");
    } finally { await active.release(); }
  });

  it("allows a recycled process number with " + probe, async ({ dir }) => {
    const id = await committedId();
    priorOwner(dir, id, process.pid);
    if (denied) vi.spyOn(process, "kill").mockImplementation(() => signal("EPERM"));
    expect(await committedId()).toBe(id);
  });
}

it("leaves the new lock intact when its previous holder releases after EPERM", async ({ dir }) => {
  const original = await resume();
  const id = original.journal.id;
  vi.spyOn(process, "kill").mockImplementation(() => signal("EPERM"));
  priorOwner(dir, id, process.pid);
  const successor = await resume();
  try {
    await original.release();
    expect(existsSync(join(dir, "profile", "uploads", id + ".json.lock", "owner.json"))).toBe(true);
    await successor.save({ done: ["chart.html"] });
  } finally { await successor.release(); }
});

it("checks again when a process disappears between the signal and birth lookup", async ({ dir }) => {
  const id = await committedId();
  priorOwner(dir, id, 2_147_483_647);
  const probe = vi.spyOn(process, "kill").mockReturnValueOnce(true).mockImplementation(() => signal("ESRCH"));
  expect(await committedId()).toBe(id);
  expect(probe).toHaveBeenCalledTimes(2);
});

it("derives the same operation when the journal directory vanishes", async ({ dir }) => {
  const id = await committedId();
  rmSync(join(dir, "profile", "uploads"), { recursive: true });
  expect(await committedId()).toBe(id);
});

it("keeps the publication identity across personal token rotation", async ({ dir }) => {
  const initial = await committedId("ahp_before");
  expect(await committedId("ahp_after")).toBe(initial);
});

it("packs the same bytes on retries in different years", async ({ dir }) => {
  const relpath = "index.html", body = "<p>Soundings</p>";
  const input = [{ relpath, size: body.length, absPath: put(dir, relpath, body) }];
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2024, 2, 7));
  const original = await zipFiles(input);
  vi.setSystemTime(Date.UTC(2026, 5, 13));
  expect(await zipFiles(input)).toEqual(original);
});

const unit = 2 ** 20;
const generous = { maxBytes: 1024 * unit, maxFileBytes: 700 * unit, maxFiles: 3000 };

it("uses deployment limits in place of the default preflight ceiling", () => {
  const files = [{ absPath: "unused", relpath: "index.html", size: 600 * unit }];
  expect(() => preflightTree(files)).toThrow(/upload limits/);
  expect(() => preflightTree(files, generous)).not.toThrow();
});

it("checks the expanded bytes against the deployment budget", async ({ dir }) => {
  const path = put(dir, "report.zip", zipSync({ "index.html": Buffer.from("<p>Draft</p>") }));
  await expect(extractZip(path, { maxBytes: 5, maxFileBytes: 100, maxFiles: 5 })).rejects.toThrow(/expanded size/);
  const tree = await extractZip(path, generous);
  try { expect(tree.files).toHaveLength(1); } finally { await tree.cleanup(); }
});
