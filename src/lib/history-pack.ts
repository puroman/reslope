import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function git(dir: string, args: string[], input: Buffer, limit: number): Promise<Buffer> {
  const child = spawn("git", ["--git-dir=.", ...args], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
    timeout: 60_000,
  });
  const chunks: Buffer[] = [];
  let size = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > limit) child.kill("SIGKILL");
    else chunks.push(chunk);
  });
  child.stderr.resume();
  child.stdin.on("error", () => {}); // early exit is reported by close
  const done = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 && size <= limit ? resolve() : reject(new Error("Git history pack operation failed")),
    );
  });
  child.stdin.end(input);
  await done;
  return Buffer.concat(chunks);
}

async function withRepository<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "artifact-pack-"));
  try {
    await git(dir, ["init", "--bare", "--quiet", "--template=", "--object-format=sha1"], Buffer.alloc(0), 1024);
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function buildHistoryPack(files: Buffer[]) {
  return withRepository(async (dir) => {
    const ids: string[] = [];
    for (const file of files)
      ids.push((await git(dir, ["hash-object", "-w", "--stdin"], file, 64)).toString().trim());
    const pack = await git(
      dir,
      ["pack-objects", "--stdout", "--threads=1", "--window=10", "--depth=8"],
      Buffer.from(ids.join("\n") + "\n"),
      files.reduce((sum, f) => sum + f.length, 0) * 2 + 4096,
    );
    return { pack, ids };
  });
}

export function unpackHistoryFile(pack: Buffer, id: string, size: number) {
  if (!/^[0-9a-f]{40}$/.test(id)) throw new Error("Invalid packed object id");
  return withRepository(async (dir) => {
    await git(dir, ["index-pack", "--stdin"], pack, 128);
    const file = await git(dir, ["cat-file", "blob", id], Buffer.alloc(0), size);
    if (file.length !== size) throw new Error("Packed file length mismatch");
    return file;
  });
}
