import { currentApiPath } from "@reslope/contracts/api-paths";
import * as paths from "@reslope/contracts/mount-path";
import { config } from "./config";

export const appBasePath = () => config.basePath;
export const localPath = (path: string) => paths.localPath(config.basePath, path);
/** The path of a request inside the mount. An address from before 0.4, such as /api/v1/tenants, reads as today's. */
export const requestPath = (request: Request) => currentApiPath(localPath(new URL(request.url).pathname));
export function appPath<T extends string | undefined>(path: T): T {
  return (path === undefined ? path : paths.mountPath(config.basePath, path)) as T;
}
export const appFetch: typeof fetch = (resource, options) =>
  globalThis.fetch(typeof resource !== "string" ? resource : appPath(resource), options);
