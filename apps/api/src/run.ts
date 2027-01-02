import { access, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { closeDb } from "@/lib/db";
import { closeSiteEvents } from "@/lib/site-events";
import { config } from "@/lib/config";
import { startConnectorWorker } from "@/lib/connector-worker";
import { startDataRetentionWorker } from "@/lib/data/retention";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { startHistoryWorker } from "@/lib/s3-history-worker";
import { startPackageWorker } from "@/lib/package-jobs";
import { backendsInUse } from "@/lib/runtime";
import { UnsupportedSchemaError } from "@/lib/schema";
import { startSiteWorker } from "@/lib/site-worker";
import { refreshSettings } from "@/lib/settings";
import { listenBun, type Handler } from "./http/bun";
import { listenerConfig, validateRuntimeConfig } from "./runtime-config";

function databaseErrorCode(error: unknown) {
  if (!(error instanceof Error)) return "";
  // Bun SQL puts the PostgreSQL SQLSTATE in errno. The pg event listener puts it in code.
  if ("errno" in error && typeof error.errno === "string" && /^[0-9A-Z]{5}$/.test(error.errno)) return error.errno;
  if ("code" in error && typeof error.code === "string" && /^(?:[0-9A-Z]{5}|E[A-Z0-9_]{2,47})$/.test(error.code)) return error.code;
  return "";
}

/** What local mode adds to the hosted server. */
export interface LocalParts {
  /** Runs once the database is open and before anything listens. */
  prepare(): Promise<void>;
  front(api: Handler): Handler;
  /** Runs when the port is known. */
  announce(origin: string): Promise<void>;
  /** Runs when everything has started. `stop` ends the server in order and may be called again. */
  started(stop: () => void): void;
  /** The time a stop may take, in milliseconds. */
  stopLimit: number;
}

async function main(local?: LocalParts) {
  const { host, port, basePath } = listenerConfig();
  const workerEnabled = config.packageWorkerEnabled;
  if (config.storageDriver === "local") {
    await mkdir(config.dataDir, { recursive: true });
    await access(config.dataDir, constants.W_OK | constants.X_OK);
  }
  // Driver errors can include connection parameters. Only describe a database we opened.
  try {
    await refreshSettings();
  } catch (error) {
    if (error instanceof UnsupportedSchemaError) throw error;
    const code = databaseErrorCode(error);
    throw new Error(`Could not initialize PostgreSQL${code ? ` (${code})` : ""}. Check RESLOPE_DATABASE_URL and database access.`);
  }
  validateRuntimeConfig();
  for (const line of backendsInUse()) console.info("[api] " + line);

  await local?.prepare();
  const listener = listenBun(host, port, basePath, local?.front);
  try {
    await local?.announce(listener.origin);
  } catch (error) {
    await listener.close();
    throw error;
  }
  const history = config.storageDriver === "s3" && config.s3HistoryEnabled ? startHistoryWorker() : undefined;
  const retention = startDataRetentionWorker();
  const connectors = startConnectorWorker();
  const sites = config.hostedSites ? startSiteWorker() : undefined;
  const worker = workerEnabled ? startPackageWorker() : undefined;
  console.info(`[api] package worker ${workerEnabled ? "enabled" : "disabled"}`);
  console.info(`[api] listening on ${listener.origin}${basePath}`);

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => {
      console.error("[api] grace period expired");
      process.exit(1);
    }, local?.stopLimit ?? 30_000);
    deadline.unref();
    try {
      await Promise.all([listener.close(), worker?.stop(), history?.stop(), retention.stop(), connectors.stop(), sites?.stop(), closeSiteEvents()]);
      await drainAfterResponseWork();
      await closeDb();
    } finally {
      // In local mode the limit also covers anything that keeps the process alive after this.
      if (!local) clearTimeout(deadline);
    }
  }
  function stop() {
    void shutdown().catch(error => {
      console.error("[api] shutdown failed:", error);
      process.exitCode = 1;
    });
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  local?.started(stop);
}

export async function startServer(local?: () => Promise<LocalParts>) {
  try {
    await main(local && await local());
  } catch (error) {
    await closeDb().catch(() => {});
    console.error("[api] startup failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
