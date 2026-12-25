import { createArtifactClient } from "@reslope/client";
import type { DirectoryCardDetails, FeedSite } from "@reslope/contracts/directory";
import { RequestError } from "@reslope/connections/requests";
import { fetchFor } from "@/accounts";
import { keepCover, tidyCovers } from "@/covers";
import type { Artifact, ArtifactPage, Library } from "@/data";
import { readBytes } from "@/request";

const pageSize = 24;
/** The server makes them at most 2 MiB large. */
const coverSize = 4 * 1024 * 1024;
const tidied = new Set<string>();

/** One piece of work that ends with the caller's signal or after this time, whichever comes first. */
async function within<T>(time: number, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
  signal.throwIfAborted?.();
  const stop = new AbortController(), end = () => stop.abort();
  const timer = setTimeout(end, time);
  signal.addEventListener("abort", end);
  try { return await work(stop.signal); } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
    // Ends what is still coming in.
    end();
  }
}

/** What the app shows of an artifact. A slug and a picture's version become part of an address and of a file's name. */
function artifact({ slug, title, kind, relationship, authorName, updatedAt, thumbnailVersion, status }: FeedSite, card?: DirectoryCardDetails): Artifact {
  const target = status?.recommended, version = target?.basis === "official" && target.slug === slug ? target.versionId : undefined;
  // As in the browser: the picture has to show the version that opens.
  const fits = thumbnailVersion && /^[\w.-]{1,150}$/.test(thumbnailVersion) && !card?.takenDownAt
    && (!version || thumbnailVersion === version || thumbnailVersion.startsWith(`${version}.p`));
  return {
    slug, title: title || slug, kind, updatedAt, own: relationship === "owned", author: authorName ?? undefined,
    official: status ? Boolean(status.official) && !status.draft && status.lifecycle.state === "active" : Boolean(card?.officialVersionId),
    page: `/s/${encodeURIComponent(slug)}${version ? `?version=${encodeURIComponent(version)}` : ""}`,
    cover: fits ? thumbnailVersion : undefined,
  };
}

/** The same artifacts in the same order as "All" in the browser. */
export async function readArtifacts(library: Library, page: number, signal: AbortSignal): Promise<ArtifactPage> {
  if (!tidied.has(library.id)) tidyCovers(library);
  tidied.add(library.id);
  const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
  let late = false;
  try {
    const { sites, pinnedSites = [], cards = {}, total } = await within(20_000, signal, async stop => {
      try { return await client.feed({ scope: "feed", page, pageSize }, { controls: "cards", signal: stop }); } finally { late = stop.aborted; }
    });
    const [pinned, artifacts] = [pinnedSites, sites].map(all => all.filter(({ slug }) => /^[\w-]{1,100}$/.test(slug)).map(site => artifact(site, cards[site.slug])));
    return { ok: true, pinned, artifacts, more: (page + 1) * pageSize < total };
  } catch (error) {
    return { ok: false, reason: late || error instanceof RequestError && error.failure.reason === "offline" ? "offline" : "refused" };
  }
}

/** Whether these are a PNG, a JPEG or a WebP, told by the first bytes. What the server calls them does not count. */
function pictureType(bytes: Uint8Array) {
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  return start.startsWith("RIFF") && start.endsWith("WEBP") ? "image/webp" : undefined;
}

/** An address of the picture on this phone, never one of a server. Throws if there was no answer. */
export async function loadCover(library: Library, artifact: Artifact, signal: AbortSignal) {
  const { slug, cover = "" } = artifact;
  return within(20_000, signal, async stop => {
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/thumbnails/${encodeURIComponent(slug)}?v=${encodeURIComponent(cover)}`, { signal: stop });
    // The server has only the newest picture and answers with that, whatever the address says.
    if ((response.headers.get("x-thumbnail-version") ?? cover) !== cover) return;
    const bytes = response.status === 200 ? await readBytes(response, coverSize) : undefined, type = bytes && pictureType(bytes);
    if (!type) return;
    // A picture of shared data is only good for now, so it stays in memory.
    const passing = /no-store/i.test(response.headers.get("cache-control") ?? "");
    return (passing ? undefined : keepCover(library, artifact, bytes)) ?? `data:${type};base64,${base64(bytes)}`;
  });
}

function base64(bytes: Uint8Array) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text);
}
