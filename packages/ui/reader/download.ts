const FRAME_LIFETIME_MS = 300_000, LINK_LIFETIME_MS = 60_000;

/** Saves bytes the page already holds. */
export function downloadBlobFile(blob: Blob, filename: string) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), LINK_LIFETIME_MS);
}

/** Lets the browser save a signed address. The frame can do nothing else; it only loads a page when there is no file. */
function downloadAddress(address: unknown, onTransferError?: () => void) {
  const url = typeof address === "string" && URL.canParse(address) ? new URL(address) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error();
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.setAttribute("sandbox", "allow-downloads");
  frame.setAttribute("aria-hidden", "true");
  frame.referrerPolicy = "no-referrer";
  frame.src = url.href;
  frame.onload = () => { frame.remove(); onTransferError?.(); };
  document.body.append(frame);
  window.setTimeout(() => frame.remove(), FRAME_LIFETIME_MS);
}

function filenameOf(response: Response) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  try { return encoded && decodeURIComponent(encoded); } catch { /* A broken name is no name. */ }
}

/** Downloads a version, or the current one. Fails with the server's words when it refuses, or with none when it broke. */
export const downloadSite = (request: typeof fetch, slug: string, version: string | undefined, onTransferError?: () => void, signal?: AbortSignal) =>
  save(request, slug, { ...(version && { version }) }, `${slug}.zip`, { signal }, onTransferError);

/** One version of a package, as this reader has it open. */
export type PackageFiles = { slug: string; versionId: string; shareToken?: string };

/** Downloads one file of a package. Fails like `downloadSite`. */
export const downloadFile = (request: typeof fetch, { slug, versionId, shareToken }: PackageFiles, file: string) =>
  save(request, slug, { version: versionId, file }, file.split("/").pop()!, shareToken ? { headers: { "x-artifact-share": shareToken } } : {});

async function save(request: typeof fetch, slug: string, wanted: Record<string, string>, name: string, init: RequestInit, onTransferError?: () => void) {
  const query = new URLSearchParams({ ...wanted, delivery: "direct" });
  const response = await request(`/api/v1/artifacts/${encodeURIComponent(slug)}/download?${query}`, { cache: "no-store", ...init }).catch(() => null);
  if (!response) throw new Error();
  if (!response.ok) throw new Error(response.status < 500 && (await response.json().catch(() => null))?.error || "");
  if (response.headers.get("content-type")?.includes("application/json")) downloadAddress((await response.json().catch(() => null))?.url, onTransferError);
  else downloadBlobFile(await response.blob(), filenameOf(response) || name);
}
