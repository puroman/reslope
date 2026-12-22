export interface HeaderBag { get(name: string): string | null | undefined }
export const forwardedProto = (headers: HeaderBag) => headers.get("x-forwarded-proto")?.split(",", 1)[0].trim() ?? "";

export function cookie(raw: string | null, name: string) {
  let result: string | undefined;
  const prefix = name + "=";
  for (const part of raw?.split(";") ?? []) {
    const field = part.trim();
    if (!field.startsWith(prefix)) continue;
    if (result !== undefined) return null;
    result = field.substring(prefix.length);
  }
  if (result === undefined) return null;
  try { return decodeURIComponent(result); } catch { return null; }
}

const prefix = /^(?:\/[\w-]+)*$/;
export function validateMount(value: string, reserved: readonly string[]) {
  if (!prefix.test(value)) throw new Error("Invalid RESLOPE_BASE_PATH");
  if (reserved.includes(value.split("/", 2)[1]))
    throw new Error("RESLOPE_BASE_PATH starts with a reserved application route; use a distinct prefix such as /reslope");
}

export function parsePublicUrl(input: string) {
  const address = input.trim();
  const url = new URL(address);
  const plain = !url.username && !url.password && !url.search && !url.hash;
  const allowed = url.protocol === "http:" || url.protocol === "https:";
  if (allowed && plain && (url.pathname === "/" || prefix.test(url.pathname)) && address === url.href.replace(/\/$/, "")) return address;
  throw new Error("Public URLs must be normalized http(s) addresses with an optional path and no credentials, query or fragment");
}

// Only the first protocol is used. The host comes from Host or the request URL.
export function publicAddress(headers: HeaderBag, fallback: string | undefined, configured: string, mount: string) {
  if (configured) return parsePublicUrl(configured);
  const url = fallback ? new URL(fallback) : undefined;
  const host = headers.get("host") || url?.host;
  if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(host)) return null;
  const scheme = forwardedProto(headers) || url?.protocol.slice(0, -1) || "http";
  if (!["http", "https"].includes(scheme)) throw new Error("Invalid public protocol");
  return scheme + "://" + host.toLowerCase() + mount;
}
