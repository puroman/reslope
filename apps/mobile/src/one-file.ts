import { savedFile } from "@reslope/contracts/package-contract";
import { RequestError } from "@reslope/connections/requests";
import { fetchFor } from "@/accounts";
import type { Saving } from "@/artifact-bridge";
import { base64 } from "@/artifacts";
import type { Library } from "@/data";
import { beginSave } from "@/saves";

/** Android has all of it in memory on the way to its place. */
export const largestFile = 50 * 1024 * 1024;
/** Without a byte for this long, nothing more comes. */
const quiet = 30_000;

/** `missing`: the server has no such file, or not for this person. */
export type OneFile = { ok: true; file: Saving } | { ok: false; reason: "missing" | "large" | "unreachable" | "problem" | "stopped" };

/** A server that does not know `file` sends the whole version, also as an archive that can have the very same name. */
function isOneFile({ headers }: Response, name: string, version: string) {
  const type = headers.get("content-type")?.split(";")[0]!.trim().toLowerCase(), said = /filename\*=UTF-8''([^;]+)/i.exec(headers.get("content-disposition") ?? "")?.[1];
  try { return type === "application/octet-stream" && said !== undefined && decodeURIComponent(said) === name && headers.get("x-artifact-version") === version; } catch { return false; }
}

/** Loads one file of an uploaded folder for the person who has just agreed to it. `keep` or `drop` belongs at its end. Never throws. */
export async function loadFile({ id, baseUrl }: Library, { slug, version, path }: { slug: string; version: string; path: string }, signal: AbortSignal, onSize: (size: number) => void): Promise<OneFile> {
  const stop = new AbortController(), end = () => stop.abort();
  let timer: ReturnType<typeof setTimeout> | undefined, file: Saving | undefined, whole = false, silent = false;
  /** Not every system ends a request when told to. One promise for all of them would hold every part until the end. */
  const next = <T>(work: Promise<T>) => {
    clearTimeout(timer);
    timer = setTimeout(() => { silent = true; end(); }, quiet);
    return new Promise<T>((resolve, reject) => {
      const over = () => reject(new Error("Over"));
      if (stop.signal.aborted) over();
      stop.signal.addEventListener("abort", over);
      work.then(resolve, reject).finally(() => stop.signal.removeEventListener("abort", over));
    });
  };
  const no = (reason: Exclude<OneFile, { ok: true }>["reason"]) => ({ ok: false as const, reason });
  signal.addEventListener("abort", end);
  try {
    if (signal.aborted) return no("stopped");
    if (savedFile(path) !== path) return no("missing");
    const query = `version=${encodeURIComponent(version)}&file=${encodeURIComponent(path)}`, name = path.split("/").pop()!;
    const response = await next(fetchFor(id)(`${baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}/download?${query}`, { signal: stop.signal }));
    if (response.status === 404 || response.status === 410) return no("missing");
    if (response.status !== 200 || !isOneFile(response, name, version)) return no("problem");
    const sent = response.headers.get("x-artifact-size"), said = sent ?? response.headers.get("content-length"), reader = response.body?.getReader();
    if (Number(said) > largestFile) return no("large");
    /** The network can also go in the middle of a file. */
    const read = () => next(reader!.read()).catch(() => { silent = true; throw new Error("The file broke off"); });
    file = beginSave(name);
    // An empty file has no parts.
    file.add("");
    let size = 0;
    for (let part = reader && await read(); part && !part.done; part = await read()) {
      size += part.value.byteLength;
      if (size > largestFile) return no("large");
      file.add(base64(part.value));
      onSize(size);
    }
    if (said !== null && (sent !== null || !response.headers.get("content-encoding")) && size !== Number(said)) return no("unreachable");
    whole = true;
    return { ok: true, file };
  } catch (error) {
    return no(signal.aborted ? "stopped" : silent || error instanceof RequestError && error.failure.reason === "offline" ? "unreachable" : "problem");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
    // Ends what is still coming in.
    end();
    if (!whole) file?.drop();
  }
}
