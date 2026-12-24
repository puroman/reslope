import { isAbsolute } from "node:path";
import { enterLocalMode } from "@/lib/config";

/** Settings of a hosted server that have no meaning or would let somebody else in. */
const refused = [
  "OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "EMA_TRUSTED_ISSUERS", "PUBLISH_API_TOKEN", "ADMIN_EMAILS",
  "ALLOWED_EMAIL_DOMAINS", "GUEST_SIGN_IN", "SIGN_IN_DOMAINS", "SIGN_IN_EMAILS", "S3_BUCKET", "BASE_PATH",
];
const fixed = {
  API_HOST: "127.0.0.1", DB_DRIVER: "postgres", STORAGE_DRIVER: "local",
  CREATE_POLICY: "login", DEFAULT_VISIBILITY: "private", DEFAULT_AUDIENCE: "private",
  OAUTH_DCR: "off",
  SIGN_IN_POLICY: "open", // It filters provider accounts by address, and the owner has none.
};
const address = /^http:\/\/(?:127\.0\.0\.1|(?:[a-z0-9-]+\.)*localhost):([1-9]\d{0,4})$/;

/** Fills in the private defaults, or names every setting that contradicts them. Never quotes a value. */
export function applyLocalSettings(env: NodeJS.ProcessEnv = process.env) {
  const read = (name: string) => env["RESLOPE_" + name]?.trim() ?? "";
  const errors = refused.filter(read).map(name => `RESLOPE_${name} belongs to a hosted server. Remove it.`);
  for (const [name, value] of Object.entries(fixed)) {
    if (read(name) && read(name).toLowerCase() !== value) errors.push(`RESLOPE_${name} must be ${value} or unset.`);
  }
  const url = read("PUBLIC_URL").replace(/\/+$/, ""), port = address.exec(url)?.[1];
  if (url && !port) errors.push("RESLOPE_PUBLIC_URL must be http://127.0.0.1:PORT or http://NAME.localhost:PORT.");
  if (read("API_PORT")) errors.push("RESLOPE_API_PORT is not used. Put the port in RESLOPE_PUBLIC_URL.");
  if (!isAbsolute(env.RESLOPE_DATA_DIR ?? "")) errors.push("RESLOPE_DATA_DIR must be the absolute path of the library's own directory.");
  if (errors.length) throw new Error("These settings do not fit local mode:\n" + errors.join("\n"));

  for (const [name, value] of Object.entries(fixed)) env["RESLOPE_" + name] = value;
  env.RESLOPE_INDEXING = "off";
  env.RESLOPE_API_PORT = port ?? "0";
  enterLocalMode();
}
