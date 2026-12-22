import { config } from "./config";
import { publicAddress, type HeaderBag } from "./requests/address";
export { parsePublicUrl } from "./requests/address";

export const baseFromHeaders = (headers: HeaderBag, fallback?: string) =>
  publicAddress(headers, fallback, config.publicUrl, config.basePath);
export const requestBase = ({ headers, url }: Request) =>
  baseFromHeaders(headers, url) ?? new URL(url).origin + config.basePath;
