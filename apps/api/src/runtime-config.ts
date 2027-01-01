import { validateBasePath } from "@/lib/base-path";
import { parsePublicUrl } from "@/lib/public-base";
import { config } from "@/lib/config";
import { connectionErrors, describeRuntime } from "@/lib/runtime";
import { isIP } from "node:net";

export function listenerConfig() {
  void config.instanceLook;
  const host = config.apiHost;
  const value = config.apiPort;
  const port = Number(value);
  const basePath = config.basePath;

  if (!/^\d+$/.test(value) || port > 65535) throw new Error("RESLOPE_API_PORT must be an integer between 0 and 65535");
  if (!isIP(host) && !/^[A-Za-z0-9.-]+$/.test(host)) throw new Error("RESLOPE_API_HOST must be a hostname or IP address");
  if (config.dbDriver !== "postgres") throw new Error("The API requires PostgreSQL. Set RESLOPE_DATABASE_URL and use RESLOPE_DB_DRIVER=postgres.");
  if (!config.databaseUrl) throw new Error("RESLOPE_DATABASE_URL is required");
  const errors = connectionErrors();
  if (errors.length) throw new Error(errors.join("\n"));
  if (!/^postgres(?:ql)?:$/.test(URL.parse(config.databaseUrl)?.protocol ?? "")) {
    throw new Error("RESLOPE_DATABASE_URL must be a postgres:// or postgresql:// connection URL");
  }

  validateBasePath(basePath);
  const publicPath = config.publicUrl ? new URL(parsePublicUrl(config.publicUrl)).pathname : "/";
  if ((publicPath === "/" ? "" : publicPath) !== basePath) {
    throw new Error("RESLOPE_PUBLIC_URL path must match RESLOPE_BASE_PATH");
  }

  return { host, port, basePath };
}

export function validateRuntimeConfig() {
  const { errors } = describeRuntime();
  if (config.s3HistoryEnabled && config.storageDriver !== "s3") errors.push("RESLOPE_S3_HISTORY requires S3 storage.");
  if (errors.length) throw new Error(errors.join("\n"));
}
