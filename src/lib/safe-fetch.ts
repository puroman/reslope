import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Readable, Writable, type Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createBrotliDecompress, createGunzip, createInflate, createZstdDecompress } from "node:zlib";

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 2 * 1024 * 1024;
const LARGE_BYTES = 16 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NO_BODY_STATUSES = new Set([204, 205]);

type ErrorCode = "host" | "dns" | "request" | "status" | "size" | "body";

export class SafeFetchError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = "SafeFetchError";
  }
}

interface SafeFetchOptions {
  allowedHost: string;
  allowedPort?: number;
  method?: string;
  headers?: HeadersInit;
  body?: string | Uint8Array<ArrayBuffer>;
  timeoutMs?: number;
  maxBytes?: number;
  /** Up to 16 MB, for the files of a website. */
  large?: boolean;
  /** Other answers than 2xx that are no error. A redirect among them is returned and never followed. */
  acceptStatuses?: readonly number[];
  /** Also a host on a private network. Only for one that the operator of the server named. */
  allowPrivate?: boolean;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
type LookupLike = (host: string) => Promise<{ address: string }[]>;
let testTransport: { fetch?: FetchLike; lookup?: LookupLike } | null = null;

export function __setSafeFetchTransportForTests(transport: typeof testTransport): void {
  if (process.env.NODE_ENV !== "test") throw new Error("The outbound test transport is only available in tests");
  testTransport = transport;
}

const nonPublic = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) nonPublic.addSubnet(address, prefix);
for (const [address, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3ffe::", 16], ["3fff::", 20],
] as const) nonPublic.addSubnet(address, prefix, "ipv6");

const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");

function publicAddress(address: string): LookupAddress | null {
  const family = isIP(address);
  if (family === 4) return nonPublic.check(address) ? null : { address, family };
  if (family !== 6 || address.includes("%")) return null;
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const mapped = canonical.match(/^::ffff:([\da-f]+):([\da-f]+)$/);
  if (mapped) return publicAddress(mapped.slice(1).flatMap(part => [parseInt(part, 16) >> 8, parseInt(part, 16) & 255]).join("."));
  if (!globalUnicast.check(canonical, "ipv6") || nonPublic.check(canonical, "ipv6")) return null;
  return { address: canonical, family };
}

function normalizedHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, "");
}

function pinnedLookup(host: string, addresses: LookupAddress[]): LookupFunction {
  return (hostname, { all, family }, callback) => {
    const requestedFamily = family === "IPv4" ? 4 : family === "IPv6" ? 6 : family;
    const matches = requestedFamily ? addresses.filter((entry) => entry.family === requestedFamily) : addresses;
    if (normalizedHost(hostname) !== host || !matches.length) {
      return callback(new Error("No checked address for the socket"), "");
    }
    if (all) return callback(null, matches);
    callback(null, matches[0].address, matches[0].family);
  };
}

interface IncomingResponse {
  status: number;
  headers: Headers;
  body: Readable | null;
}

type OutgoingRequest = Pick<SafeFetchOptions, "method" | "headers" | "body"> & { signal: AbortSignal };

async function openPinned(url: URL, host: string, addresses: LookupAddress[], {
  method, headers, body, signal,
}: OutgoingRequest): Promise<IncomingResponse> {
  const outgoingHeaders = new Headers(headers);
  outgoingHeaders.set("host", url.host);
  if (!outgoingHeaders.has("accept-encoding")) outgoingHeaders.set("accept-encoding", "gzip, deflate, br, zstd");
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(url, {
      method, headers: Object.fromEntries(outgoingHeaders), signal,
      lookup: pinnedLookup(host, addresses), agent: false, servername: host, rejectUnauthorized: true,
    }, resolve);
    req.on("error", reject);
    req.end(body);
  });
  const responseHeaders = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (Array.isArray(value)) value.forEach((entry) => responseHeaders.append(name, entry));
    else if (value !== undefined) responseHeaders.set(name, value);
  }
  return { status: res.statusCode ?? 0, headers: responseHeaders, body: res };
}

const decoders = new Map<string, () => Transform>([
  ["gzip", createGunzip], ["deflate", createInflate], ["br", createBrotliDecompress], ["zstd", createZstdDecompress],
]);

function limitBytes(maxBytes: number) {
  return async function* (source: AsyncIterable<Buffer>) {
    let total = 0;
    for await (const chunk of source) {
      total += chunk.byteLength;
      if (total > maxBytes) throw new SafeFetchError("size", "Outbound response is too large");
      yield chunk;
    }
  };
}

async function readBody(response: IncomingResponse, maxBytes: number, signal: AbortSignal, decoded: boolean) {
  if (!response.body) return null;
  if (Number(response.headers.get("content-length")) > maxBytes) {
    throw new SafeFetchError("size", "Outbound response is too large");
  }
  const encoding = response.headers.get("content-encoding")?.toLowerCase() ?? "identity";
  const decoder = decoders.get(encoding);
  if (encoding !== "identity" && !decoder) {
    throw new SafeFetchError("body", "Outbound response has an unsupported content encoding");
  }
  const stages = decoder && !decoded ? [limitBytes(maxBytes), decoder()] : [];
  const chunks: Buffer[] = [];
  const collect = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk);
      done();
    },
  });
  try {
    await pipeline([response.body, ...stages, limitBytes(maxBytes), collect], { signal });
  } catch (error) {
    if (error instanceof SafeFetchError) throw error;
    throw new SafeFetchError("body", "Outbound response could not be read");
  }
  return Buffer.concat(chunks);
}

const refuse = () => new SafeFetchError("host", "The outbound URL must use the allowed public HTTPS host and port");

function checkedHost(url: URL, allowPrivate = false) {
  const host = normalizedHost(url.hostname);
  if (url.protocol !== "https:" || url.username || url.password || url.port === "0" || isIP(host) || host.startsWith("[")
      || (!allowPrivate && (!host.includes(".") || /\.(localhost|local|internal|home\.arpa)$/.test(host)))) throw refuse();
  return host;
}

async function resolveHost(host: string, allowPrivate = false): Promise<LookupAddress[]> {
  const forTest = process.env.NODE_ENV === "test" ? testTransport?.lookup : undefined;
  let resolved: { address: string }[];
  try {
    resolved = await (forTest ? forTest(host) : lookup(host, { all: true }));
  } catch {
    throw new SafeFetchError("dns", "The outbound host could not be resolved");
  }
  const addresses = resolved.map(({ address }) => allowPrivate ? { address, family: isIP(address) } : publicAddress(address));
  if (!addresses.length || !addresses.every((address) => address !== null)) throw refuse();
  return addresses;
}

/** Tells early that an address can never be reached. Each request checks it again. */
export async function checkDestination(target: string, allowPrivate = false): Promise<URL> {
  const url = URL.parse(target);
  if (!url) throw refuse();
  await resolveHost(checkedHost(url, allowPrivate), allowPrivate);
  return url;
}

export async function safeFetch(target: string | URL, options: SafeFetchOptions): Promise<Response> {
  const url = new URL(target);
  const host = checkedHost(url, options.allowPrivate);
  if (host !== normalizedHost(options.allowedHost) || Number(url.port || 443) !== (options.allowedPort ?? 443)) throw refuse();

  const timeoutMs = Math.min(options.timeoutMs ?? TIMEOUT_MS, TIMEOUT_MS);
  const maxBytes = options.large ? LARGE_BYTES : Math.min(options.maxBytes ?? MAX_BYTES, MAX_BYTES);
  if (!(timeoutMs > 0 && maxBytes > 0)) throw new RangeError("Outbound request limits must be positive");
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let phase: "request" | "body" = "request";
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SafeFetchError(phase, "Outbound request deadline exceeded")), timeoutMs);
  });

  const { fetch: fetchForTest } = (process.env.NODE_ENV === "test" && testTransport) || {};
  let response: IncomingResponse | undefined;
  try {
    const addresses = await Promise.race([resolveHost(host, options.allowPrivate), deadline]);

    const init = { method: options.method, headers: options.headers, body: options.body, signal, redirect: "error" as const };
    try {
      if (fetchForTest) {
        const res = await Promise.race([fetchForTest(String(target), init), deadline]);
        response = { status: res.status, headers: res.headers, body: res.body && Readable.fromWeb(res.body as NodeReadableStream) };
      } else {
        response = await Promise.race([openPinned(url, host, addresses, init), deadline]);
      }
    } catch (error) {
      if (error instanceof SafeFetchError) throw error;
      throw new SafeFetchError("request", "Outbound request could not be fetched");
    }
    const { status, headers } = response;
    if (REDIRECT_STATUSES.has(status) && !options.acceptStatuses?.includes(status)) throw new SafeFetchError("request", "Outbound redirects are refused");
    if ((status < 200 || status >= 300) && !options.acceptStatuses?.includes(status)) {
      throw new SafeFetchError("status", `Outbound request failed (HTTP ${status})`, status);
    }

    phase = "body";
    const hasBody = options.method?.toUpperCase() !== "HEAD" && !NO_BODY_STATUSES.has(status);
    const body = hasBody ? await Promise.race([readBody(response, maxBytes, signal, !!fetchForTest), deadline]) : null;
    const result = new Response(body, { status, headers });
    result.headers.delete("content-encoding");
    result.headers.delete("content-length");
    return result;
  } finally {
    clearTimeout(timer);
    response?.body?.destroy();
    controller.abort();
  }
}
