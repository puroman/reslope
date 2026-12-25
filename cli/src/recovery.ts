import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileBlob, type WalkedFile } from "./archive.js";
import { ApiError, type ReslopeClient, type VersionResult } from "./client.js";
import { configDir } from "./config.js";
import { t } from "./i18n.js";

export interface Journal {
  id: string;
  createdAt: number;
  fingerprint: string;
  versionId?: string;
  generation: number;
  inlineAttempted?: boolean;
  publicationInline?: "paste" | "file";
  compactHtml?: boolean;
  commitAttempted?: boolean;
  done: string[];
  result?: VersionResult;
  error?: { message: string; status?: number; code?: string };
}

async function birth(pid: number) {
  if (process.platform === "linux") {
    const fields = await readFile(`/proc/${pid}/stat`, "utf8");
    const boot = await readFile("/proc/sys/kernel/random/boot_id", "utf8");
    return boot.trim() + ":" + fields.slice(fields.lastIndexOf(")") + 2).split(/\s+/)[19];
  }
  const value = process.platform === "win32"
    ? execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().Ticks`])
    : execFileSync("ps", ["-p", String(pid), "-o", "lstart="], { env: { ...process.env, LC_ALL: "C" } });
  if (!value.toString().trim()) throw new Error(t("Could not determine publication process birth time"));
  return value.toString().trim();
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    switch ((error as NodeJS.ErrnoException).code) {
      case "ESRCH": return false;
      case "EPERM": return true;
      default: throw error;
    }
  }
}

async function acquire(lock: string) {
  const owner = join(lock, "owner.json"), nonce = randomUUID();
  const read = async () => JSON.parse(await readFile(owner, "utf8"));
  const claim = () => mkdir(lock, { mode: 0o700 });
  const identity = { pid: process.pid, birth: await birth(process.pid), nonce };
  try { await claim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const prior = await read().catch(() => { throw new Error(t("Publication lock is incomplete or from an older client. Inspect {lock} before removing it.", { lock })); });
    if (!Number.isSafeInteger(prior.pid) || prior.pid < 1 || typeof prior.birth !== "string") throw new Error(t("Invalid recovery lock: {lock}", { lock }));
    if (alive(prior.pid)) {
      const start = await birth(prior.pid).catch(e => { if (alive(prior.pid)) throw e; });
      if (start === prior.birth) throw new Error(t("This publication is already running in another process"));
    }
    await rm(lock, { recursive: true });
    await claim();
  }
  await writeFile(owner, JSON.stringify(identity), { mode: 0o600 });
  const owns = () => read().then(data => data.nonce === nonce, () => false);
  return {
    async check() { if (!await owns()) throw new Error(t("Publication lock changed; stop and retry with the same operation key")); },
    async release() { if (await owns()) await rm(lock, { recursive: true, force: true }); },
  };
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function fileHash(file: string, blob?: Blob) {
  const hash = createHash("sha256");
  for await (const chunk of (blob ?? await fileBlob(file)).stream()) hash.update(chunk);
  return hash.digest("hex");
}

/** Names a publication here and, with a suffix for each step, on the server. */
export const publicationId = async (client: ReslopeClient, key: string) => digest([await client.recoveryIdentity(), key]);

export async function recovery(client: ReslopeClient, files: WalkedFile[], parameters: unknown) {
  const sources = new Map<string, Blob>(), hashes = new Map<string, string>();
  for (const { relpath, absPath, size, root } of files) {
    const blob = await fileBlob(absPath, root);
    if (blob.size !== size) throw new Error(t("The file changed during upload"));
    sources.set(relpath, blob);
    hashes.set(relpath, await fileHash(absPath, blob));
  }
  const fingerprint = digest([files.map(f => [f.relpath, f.size, hashes.get(f.relpath)]), parameters]);
  const id = await publicationId(client, (parameters as { operationKey?: string }).operationKey || fingerprint);
  const dir = join(configDir(), "uploads"), filename = join(dir, id + ".json");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { check, release } = await acquire(filename + ".lock");
  try {
    const journal: Journal = await readFile(filename, "utf8").then(text => JSON.parse(text), error => {
      if (error.code !== "ENOENT") throw error;
      return { id, fingerprint, createdAt: Date.now(), generation: 0, done: [] };
    });
    if (fingerprint !== journal.fingerprint) throw new Error(t("This operation key was already used with different files or parameters"));
    if (Date.now() >= journal.createdAt + 7 * 86400000)
      throw new Error(t("Recovery expired. Inspect the previous publication before choosing a new --operation-key. Journal: {filename}", { filename }));
    async function save(patch: Partial<Journal> = {}) {
      const data = JSON.stringify(Object.assign(journal, patch), (k, v) => ["editToken", "claimToken"].includes(k) ? undefined : v);
      const temp = filename + "." + randomUUID();
      try {
        await writeFile(temp, data, { flag: "wx", mode: 0o600 });
        await check();
        await rename(temp, filename);
      } finally { await rm(temp, { force: true }); }
    }
    await save();
    return { journal, save, sources, hashes, release, failed(error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return save({ error: error instanceof ApiError ? { message, status: error.status, code: error.code } : { message } });
    } };
  } catch (error) { await release(); throw error; }
}
