import { closeSync, fstatSync, mkdirSync, writeSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { prepareLocalOwner } from "@/lib/application/identity/local-owner";
import { config } from "@/lib/config";
import type { Handler } from "./http/bun";
import { inProcess, localFront, type WebHandler } from "./http/local-front";
import { applyLocalSettings } from "./local-settings";
import { startServer } from "./run";

type CreateWebHandler = (options: { apiBaseUrl: string; fetch: ReturnType<typeof inProcess>; basePath: string; publicUrl: string }) => WebHandler;

/** The parent process opens this pipe. Arguments, the environment, files and logs can be read by others. */
const channel = 3;
/** An app waits for its server to stop, so this is shorter than the hosted limit. Work cut off is rolled back or tried again. */
const stopLimit = 5_000;

function isPipe(descriptor: number) {
  try {
    const stat = fstatSync(descriptor);
    // On macOS an event queue of the runtime takes the free number. It looks like a pipe without an inode.
    return stat.isSocket() || (stat.isFIFO() && stat.ino !== 0);
  } catch { return false; } // Nothing was inherited.
}

/**
 * One server per library. SQLite locks the file through the system, which lets go when the process ends in any way.
 * The wait covers a server that is still stopping when its app is opened again. It leaves room for a signal or the end of the app.
 */
async function lockLibrary() {
  mkdirSync(config.dataDir, { recursive: true });
  const lock = new DatabaseSync(join(config.dataDir, "server.lock"), { timeout: 0 });
  process.once("exit", () => lock.close()); // Keeps the lock from being collected as garbage.
  const end = Date.now() + stopLimit + 1_000;
  for (let waiting = false; ; waiting = true) {
    try {
      return lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if ((error as { errcode?: number }).errcode !== 5) throw error; // SQLITE_BUSY
    }
    if (Date.now() > end) throw new Error("Another Reslope server is using this library. Quit it first.");
    if (!waiting) console.info("[api] waiting for another server on this library to stop");
    await delay(100);
  }
}

/** Runs the API and the web app for one owner on one loopback port. */
export function startLocalServer(createWebHandler: CreateWebHandler) {
  return startServer(async () => {
    if (!isPipe(channel)) throw new Error(`Local mode must be started by an app that opens a pipe on file descriptor ${channel}.`);
    if (!isPipe(0)) throw new Error("Local mode must be started by an app that keeps a pipe on standard input open.");
    // The system closes the app's end of this pipe when the app is gone, however it ended.
    let stop: () => void = () => process.exit(1);
    process.stdin.on("error", () => {}).on("close", () => stop()).resume().unref();
    process.umask(0o077);
    applyLocalSettings();
    await lockLibrary();
    let owner: Awaited<ReturnType<typeof prepareLocalOwner>>;
    let api: Handler;
    let answer: Handler = () => new Response("Starting", { status: 503 });
    return {
      async prepare() { owner = await prepareLocalOwner(); },
      front(routes) {
        api = routes;
        return request => answer(request);
      },
      async announce(address) {
        // Only now is the port ours. A start that fails before must not touch the running server's session.
        await owner.endEarlierSessions();
        // Origin checks compare with this address. Without it they would trust the request's own Host.
        const origin = process.env.RESLOPE_PUBLIC_URL = config.publicUrl || address;
        const web = createWebHandler({ apiBaseUrl: origin, fetch: inProcess(api), basePath: "", publicUrl: origin });
        answer = localFront({ origin, api, web, openSession: owner.open });
        writeSync(channel, JSON.stringify({ url: origin, proof: owner.proof }) + "\n");
        closeSync(channel);
      },
      started(end) { stop = end; },
      stopLimit,
    };
  });
}
