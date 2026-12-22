import { once } from "node:events";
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
import { refreshSettings } from "@/lib/settings";
import { listenBun } from "./http/bun";
import { createHttpServer } from "./http/listener";
import { listenerConfig, validateRuntimeConfig } from "./runtime-config";

async function listenNode(host: string, port: number, basePath: string) {
  const { server, drainRequests, stopStreams } = createHttpServer(basePath);
  await once(server.listen(port, host), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
  const hostname = address.family === "IPv6" ? `[${address.address}]` : address.address;
  return {
    origin: `http://${hostname}:${address.port}`,
    async close() {
      const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      stopStreams();
      await closed;
      await drainRequests();
    },
  };
}

function databaseErrorCode(error: unknown) {
  if (!(error instanceof Error)) return "";
  // Bun puts the PostgreSQL SQLSTATE in errno, pg in code.
  if ("errno" in error && typeof error.errno === "string" && /^[0-9A-Z]{5}$/.test(error.errno)) return error.errno;
  if ("code" in error && typeof error.code === "string" && /^(?:[0-9A-Z]{5}|E[A-Z0-9_]{2,47})$/.test(error.code)) return error.code;
  return "";
}

async function main() {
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

  const listener = process.versions.bun ? listenBun(host, port, basePath) : await listenNode(host, port, basePath);
  const history = config.storageDriver === "s3" && config.s3HistoryEnabled ? startHistoryWorker() : undefined;
  const retention = startDataRetentionWorker();
  const connectors = startConnectorWorker();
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
    }, 30_000);
    deadline.unref();
    try {
      await Promise.all([listener.close(), worker?.stop(), history?.stop(), retention.stop(), connectors.stop(), closeSiteEvents()]);
      await drainAfterResponseWork();
      await closeDb();
    } finally {
      clearTimeout(deadline);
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
}

try {
  await main();
} catch (error) {
  await closeDb().catch(() => {});
  console.error("[api] startup failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
