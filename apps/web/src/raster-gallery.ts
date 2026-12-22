import { RASTER_PREVIEW_HEADER, rasterMediaType } from "@reslope/contracts/raster-image";

type Entry = { body: Blob; etag: string };
const recent = new WeakMap<Window, Map<string, Entry>>();
const budget = 16 * 1024 * 1024;

function remember(entries: Map<string, Entry>, url: string, entry: Entry) {
  entries.delete(url);
  if (entry.body.size > budget) return;
  entries.set(url, entry);
  let bytes = 0;
  for (const item of entries.values()) bytes += item.body.size;
  for (const [key, item] of entries) {
    if (bytes <= budget && entries.size <= 64) break;
    entries.delete(key);
    bytes -= item.body.size;
  }
}

export async function loadGalleryImage(event: MessageEvent, frame: Window | null, root: string) {
  if (!frame || event.source !== frame || typeof event.data?.artifactRaster !== "string") return;
  const port = event.ports[0];
  if (!port) return;
  let result: Blob | "denied" | null = null;
  try {
    const url = new URL(event.data.artifactRaster);
    if (url.origin !== location.origin || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith(root + "~")) return;
    const slash = url.pathname.indexOf("/", root.length + 1);
    if (slash < 0) return;
    const key = url.pathname.slice(root.length + 1, slash);
    const file = url.pathname.slice(slash);
    const mime = rasterMediaType(file);
    if (!key || !mime || file.slice(1).split("/").some(segment => {
      const value = decodeURIComponent(segment);
      return !value || value === "." || value === ".." || /[/\\%]/.test(value);
    })) return;
    port.postMessage("loading");
    const endpoint = root + file + "?__artifact_raster=1";
    let entries = recent.get(frame);
    if (!entries) { entries = new Map(); recent.set(frame, entries); }
    const cached = entries.get(endpoint);
    const headers = new Headers({ [RASTER_PREVIEW_HEADER]: key });
    if (cached) headers.set("If-None-Match", cached.etag);
    const response = await fetch(endpoint, {
      headers, cache: cached ? "no-store" : "default", credentials: "same-origin", redirect: "error",
      mode: "same-origin", signal: AbortSignal.timeout(30000),
    });
    if ([403, 404, 410].includes(response.status)) { entries.delete(endpoint); result = "denied"; return; }
    const etag = response.headers.get("etag");
    if (cached && response.status === 304 && etag === cached.etag) {
      remember(entries, endpoint, cached);
      result = cached.body;
      return;
    }
    if (response.ok && response.headers.get("content-type") === mime) {
      result = await response.blob();
      if (etag && /^"[a-f0-9]{64}"$/.test(etag)) remember(entries, endpoint, { body: result, etag });
    }
  } catch { /* Restore the native image request if the bridge is unavailable. */ }
  finally { port.postMessage(result); port.close(); }
}
