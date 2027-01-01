import { ArtifactApiError, createArtifactClient } from "@reslope/client";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import type { PreviewAddress } from "@reslope/contracts/browser";
import type { DirectoryCardDetails, FeedSite } from "@reslope/contracts/directory";
import { parseFolders } from "@reslope/contracts/folders";
import { cleanName } from "@reslope/connections/names";
import { RequestError } from "@reslope/connections/requests";
import { router } from "expo-router";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { keepCover, keepIcon, tidyCovers } from "@/covers";
import { versionOf, type Artifact, type Data, type Folder, type Hit, type Library, type LinkedDiscussion, type Page, type Pictured, type Unopened, type Version, type Where } from "@/data";
import { folderGone } from "@/gone-folders";
import { t } from "@/i18n";
import { renewOpened, renewPin } from "@/recents";
import { sender } from "@/request";
import { templateCard } from "@/template-card";
import { fileIn } from "@/web-address";

const pageSize = 24;
/** Titles can be longer than names. */
const longestTitle = 500;
/** The server makes them at most 2 MiB large. */
const coverSize = 4 * 1024 * 1024;
const iconSize = 64 * 1024;
/** One has at most 50 folders, but any number of artifacts in them. */
const foldersSize = 4 * 1024 * 1024;
const versionsSize = 4 * 1024 * 1024;
const tidied = new Set<string>();

/** One piece of work that ends with the caller's signal or after this time, whichever comes first. */
export async function within<T>(time: number, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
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
function artifact({ slug, title, kind, relationship, authorName, updatedAt, thumbnailVersion, iconVersion, status, pinned }: { iconVersion?: string } & Pick<FeedSite, "slug" | "title" | "kind" | "updatedAt" | "pinned"> & Partial<Pick<FeedSite, "relationship" | "authorName" | "thumbnailVersion" | "status">>, card?: DirectoryCardDetails): Artifact {
  const target = status?.recommended, version = target?.basis === "official" && target.slug === slug ? target.versionId : undefined;
  // As in the browser: the picture has to show the version that opens.
  const fits = thumbnailVersion && /^[\w.-]{1,150}$/.test(thumbnailVersion) && !card?.takenDownAt
    && (!version || thumbnailVersion === version || thumbnailVersion.startsWith(`${version}.p`));
  return {
    slug, title: cleanName(title ?? "", longestTitle) || slug, kind, updatedAt, own: relationship === "owned", ...(card?.takenDownAt || status?.draft || status && status.lifecycle.state !== "active" ? { inactive: true } : {}), pinned: pinned === true, author: cleanName(authorName ?? "") || undefined,
    official: status ? Boolean(status.official) && !status.draft && status.lifecycle.state === "active" : Boolean(card?.officialVersionId),
    page: `/s/${encodeURIComponent(slug)}${version ? `?version=${encodeURIComponent(version)}` : ""}`,
    cover: fits ? thumbnailVersion : undefined,
    ...(iconVersion && /^[\w.-]{1,150}$/.test(iconVersion) && !card?.takenDownAt && { icon: iconVersion }),
  };
}

/** A slug becomes part of an address. */
const withSlug = ({ slug }: { slug: string }) => /^[\w-]{1,100}$/.test(slug);
const isOffline = (error: unknown) => error instanceof RequestError && error.failure.reason === "offline";

/** What came of a question to the server, for a list. */
export async function answer<T extends object>(signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<{ ok: true } & T | { ok: false; reason: "offline" | "refused" }> {
  let late = false;
  try {
    return { ok: true, ...await within(20_000, signal, async stop => {
      try { return await work(stop); } finally { late = stop.aborted; }
    }) };
  } catch (error) {
    return { ok: false, reason: late || isOffline(error) ? "offline" : "refused" };
  }
}

/** The same artifacts in the same order as "All" in the browser, or as a folder or a search there. */
export async function readArtifacts(library: Library, page: number, signal: AbortSignal, { folder, q, part, tags = [] }: Where = {}): Promise<Page<Artifact>> {
  if (!tidied.has(library.id)) tidyCovers(library);
  tidied.add(library.id);
  const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
  return answer(signal, async stop => {
    const { sites, pinnedSites = [], cards = {}, total, query, scopeCounts, tagCounts } = await client.feed({ scope: part ?? "feed", page, pageSize, folder, q, tags }, { controls: "cards", signal: stop });
    // For a folder that is gone the server answers with everything or with nothing, and never says so.
    if (folder && (query.folder !== folder || !total)) {
      const all = await readFolders(library, stop), gone = all.ok && !all.items.some(({ id }) => id === folder);
      if (gone) folderGone(folder);
      return { pinned: [], items: [], more: false, gone };
    }
    // The pinned ones come with every answer, but only the whole library has a shelf.
    const whole = !folder && !q && !part && !tags.length;
    const [pinned, items] = [whole ? pinnedSites : [], sites].map(all => all.filter(withSlug).map(site => artifact(site, cards[site.slug])));
    renewOpened(library, [...pinned, ...items]);
    const shelf = !page && whole, count = scopeCounts?.pinned;
    const overflow = shelf && (count === undefined ? pinnedSites.length === 12 : count > pinnedSites.length);
    return { pinned, items, more: (page + 1) * pageSize < total, tags: tagCounts?.map(({ tag }) => tag), ...(overflow && { allPins: async (signal: AbortSignal) => {
      const all = new Map(pinned.map(each => [each.slug, each]));
      for (let index = 0; !signal.aborted; index++) {
        const part = await answer(signal, signal => client.feed({ scope: "pinned", page: index, pageSize }, { controls: "cards", signal }));
        if (!part.ok || part.query.scope !== "pinned" || !part.sites.length) break;
        const before = all.size;
        for (const site of part.sites) if (withSlug(site)) all.set(site.slug, artifact(site, part.cards?.[site.slug]));
        if ((index + 1) * pageSize >= part.total) return [...all.values()];
        if (index && before === all.size) break;
      }
    } }) };
  });
}

/** The accounts whose server searches everything at once. A server never takes back what it can do, so only a "no" is asked about again. */
const searchesAll = new Set<string>();

export async function search(library: Library, q: string, page: number, signal: AbortSignal): Promise<Page<Hit>> {
  const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
  if (!searchesAll.has(library.id)) {
    const said = await answer(signal, async stop => ({ yes: await client.hasFeature(await client.instance(stop), "library-search", stop) }));
    if (!said.ok) return said;
    if (said.yes) searchesAll.add(library.id);
    else {
      const old = await readArtifacts(library, page, signal, { q });
      return old.ok ? { ok: true, pinned: [], more: old.more, items: old.items.map(artifact => ({ kind: "artifact", artifact })) } : old;
    }
  }
  return answer(signal, async stop => {
    const { sites, cards = {}, entries = [], total } = await client.feed({ scope: "feed", entries: "search", page, pageSize, q }, { controls: "cards", signal: stop });
    const found = new Map(sites.filter(withSlug).map(site => [site.slug, artifact(site, cards[site.slug])]));
    renewOpened(library, [...found.values()]);
    return { pinned: [], more: (page + 1) * pageSize < total, items: entries.flatMap((entry): Hit[] => {
      if (entry.kind === "artifact") return found.has(entry.slug) ? [{ kind: "artifact", artifact: found.get(entry.slug)! }] : [];
      if (entry.kind === "template") { const template = templateCard(entry.template, entry.workspaceId); return template ? [{ kind: "template", template }] : []; }
      if (entry.kind !== "collection") return [];
      return [{ kind: "collection", folder: { id: entry.id, name: cleanName(entry.name) || t("Untitled collection"), count: entry.count } }];
    }) };
  });
}

export function readFolders(library: Library, signal: AbortSignal): Promise<Page<Folder>> {
  return answer(signal, async stop => {
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/me/folders`, { signal: stop, headers: { accept: "application/json" } });
    const bytes = response.status === 200 ? await readBytes(response, foldersSize) : undefined, text = new TextDecoder().decode(bytes);
    const said = JSON.parse(text)?.folders;
    if (!Array.isArray(said)) throw new Error("These are no folders");
    /** A server that keeps tags says so with a list, also with an empty one. */
    const tagged = said.length > 0 && said.every(each => Array.isArray(each?.tags));
    const { folders, assign } = parseFolders(text, t("Untitled collection")), all = Object.values(assign);
    return { pinned: [], items: folders.map(({ id, name, tags = tagged ? [] : undefined }) => ({ id, tags, name: cleanName(name) || t("Untitled collection"), count: all.filter(each => each === id).length })), more: false };
  });
}

export async function changeFolder(library: Library, id: string, changes: { name?: string; tags?: string[] }): ReturnType<Data["changeFolder"]> {
  const said = await about(new AbortController().signal, async signal => {
    const { status } = await fetchFor(library.id)(`${library.baseUrl}/api/v1/me/folders/${encodeURIComponent(id)}`, { method: "PATCH", signal, headers: { "content-type": "application/json" }, body: JSON.stringify(changes) });
    if (status !== 200) throw new ArtifactApiError(status, "The server did not change it");
    return {};
  });
  return said.ok ? undefined : said.reason;
}

/** The largest page that a server gives. */
const mostEntries = 48, mostPages = 2;

export async function readPiles(library: Library, signal: AbortSignal): ReturnType<Data["readPiles"]> {
  const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
  const said = await answer(signal, async stop => {
    const piles = new Map<string, Artifact[]>();
    const instance = await client.instance(stop), all = await client.hasFeature(instance, "collection-entries", stop);
    if (!all && !await client.hasFeature(instance, "mixed-feed", stop)) return { piles };
    // A person has at most 50 collections. The mixed list can be long, so only its first page counts.
    for (let page = 0, more = true; more && page < mostPages; page++) {
      const { entries = [], nextCursor } = await client.feed({ scope: "feed", entries: all ? "collections" : "mixed", page, pageSize: mostEntries }, { signal: stop });
      for (const entry of entries) if (entry.kind === "collection") piles.set(entry.id, entry.previews.filter(withSlug).slice(0, 3).map(site => artifact(site)));
      more = all && Boolean(nextCursor);
    }
    return { piles };
  });
  return said.ok ? said.piles : undefined;
}

/** Only what finds the artifact is in the route, never the address of its preview. */
export function openArtifact(artifact: Artifact, fromPin = artifact.pinned) {
  const { slug, title, kind } = artifact, version = versionOf(artifact);
  router.navigate({ pathname: "/artifact/[slug]", params: { slug, title, kind, ...(version && { version }), ...(fromPin && { pin: String(artifact.updatedAt) }) } });
}

/** One that a link names, with the account of the page that has the link. It opens over that page, so the way back leads there. */
export function openLinked({ id }: Library, { slug, title, kind }: Parameters<Data["openLinked"]>[1], version?: string, discussion?: LinkedDiscussion) {
  router.push({ pathname: "/artifact/[slug]", params: { slug, title, kind, library: id, ...discussion, ...(version && { version }) } });
}

/** What came of a question about one artifact. */
export async function about<T extends object>(signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<{ ok: true } & T | { ok: false; reason: Unopened }> {
  let late = false;
  try {
    return { ok: true, ...await within(20_000, signal, async stop => {
      try { return await work(stop); } finally { late = stop.aborted; }
    }) };
  } catch (error) {
    if (error instanceof ArtifactApiError && [404, 410].includes(error.status)) return { ok: false, reason: "missing" };
    return { ok: false, reason: late || isOffline(error) ? "unreachable" : "problem" };
  }
}

/** An artifact that uses anything of its server needs a page of the app around it. Older servers do not know that, and the policy of that page
    cannot name a bare IPv6 address. */
const framesArtifacts = async ({ baseUrl }: Library, client: ReturnType<typeof createArtifactClient>, signal: AbortSignal) =>
  !new URL(baseUrl).hostname.startsWith("[") && client.hasFeature(await client.instance(signal), "preview-frame", signal);

export function previewAddress(library: Library, slug: string, signal: AbortSignal, known: { version?: string; binding?: string }): ReturnType<Data["previewAddress"]> {
  const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
  return about(signal, async stop => {
    const address = await client.previewAddress(slug, { ...known, signal: stop }), { uses = [] } = address;
    // A page that is open already got its answer to this.
    if (!uses.length || known.binding || await framesArtifacts(library, client, stop)) return { address };
    return { address: { ...address, uses: [...uses, "preview-frame"] } };
  });
}

export async function findFile({ baseUrl }: Library, { url }: PreviewAddress, path: string, signal: AbortSignal): ReturnType<Data["findFile"]> {
  if (canonicalPreviewPath(path, true) !== path) return false;
  const answer = await about(signal, async stop => ({ status: (await sender(baseUrl)(fileIn(url, path), { method: "HEAD", signal: stop })).status }));
  if (answer.ok && answer.status === 200) return true;
  if (answer.ok && [404, 410].includes(answer.status)) return false;
}

/** A version as the server describes it, or nothing if that cannot be one. Its id becomes part of an address. */
function version(said: unknown): Version[] {
  const { id, number, current, official, createdAt, actor } = Object(said);
  if (typeof id !== "string" || !/^[\w-]{1,100}$/.test(id) || !Number.isFinite(createdAt)) return [];
  const { name, own } = Object(actor);
  return [{
    id, createdAt, current: current === true, official: official === true, own: own === true, author: typeof name === "string" && cleanName(name) || undefined,
    ...(Number.isSafeInteger(number) && number > 0 && { number }),
  }];
}

export function readVersions(library: Library, slug: string, signal: AbortSignal): ReturnType<Data["readVersions"]> {
  return about(signal, async stop => {
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}/versions?activity`, { signal: stop, headers: { accept: "application/json" } });
    if (response.status === 404) throw new ArtifactApiError(404, "The server shows no versions");
    const bytes = response.status === 200 ? await readBytes(response, versionsSize) : undefined, said = JSON.parse(new TextDecoder().decode(bytes))?.versions;
    if (!Array.isArray(said)) throw new Error("These are no versions");
    return { versions: said.flatMap(version) };
  });
}

export async function readDetails(library: Library, slug: string, signal: AbortSignal, version?: string): ReturnType<Data["readDetails"]> {
  const client = createArtifactClient({ baseUrl: library.baseUrl, fetch: fetchFor(library.id) as typeof fetch });
  const answer = await about(signal, stop => client.artifact(slug, { controls: "reader", version, signal: stop }).catch((error: unknown) => {
    if (error instanceof ArtifactApiError && error.status === 403 && error.code === "main_passcode_required") return { passcode: true as const };
    throw error;
  }));
  if (!answer.ok) return;
  if ("passcode" in answer) return { passcode: true };
  if (version && answer.version.id !== version) return;
  const { details, visit } = answer;
  return { audience: details?.audience, card: details && visit && artifact({ ...answer, ...visit, pinned: details.pinned }) };
}

/** Goes on after the page is closed: the person has asked for it. */
export async function setPinned(library: Library, { slug }: Artifact, pinned: boolean) {
  const address = `${library.baseUrl}/api/v1/me/pins/${encodeURIComponent(slug)}`;
  const done = await within(20_000, new AbortController().signal, async signal => (await fetchFor(library.id)(address, { method: pinned ? "PUT" : "DELETE", signal })).ok).catch(() => false);
  // Without the server it is as it was before the tap.
  renewPin(library, slug, done === pinned);
  return done;
}

/** Whether these are a PNG, a JPEG or a WebP, told by the first bytes. What the server calls them does not count. */
function pictureType(bytes: Uint8Array) {
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  return start.startsWith("RIFF") && start.endsWith("WEBP") ? "image/webp" : undefined;
}

/** A picture that a server sent, or nothing if it refuses, sends too much or sends something else. */
export async function readPicture(response: Response, size: number) {
  const bytes = response.status === 200 ? await readBytes(response, size) : undefined, type = bytes && pictureType(bytes);
  return type && { bytes, type };
}

/** An address of a picture that is kept nowhere but in this text. */
export const inMemory = ({ bytes, type }: { bytes: Uint8Array; type: string }) => `data:${type};base64,${base64(bytes)}`;

/** An address of the picture on this phone, never one of a server. Throws if there was no answer. */
export async function loadCover(library: Library, artifact: Pictured, signal: AbortSignal) {
  const { slug, cover = "" } = artifact;
  return within(20_000, signal, async stop => {
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/thumbnails/${encodeURIComponent(slug)}?v=${encodeURIComponent(cover)}`, { signal: stop });
    // The server has only the newest picture and answers with that, whatever the address says.
    if ((response.headers.get("x-thumbnail-version") ?? cover) !== cover) return;
    const picture = await readPicture(response, coverSize);
    if (!picture) return;
    // A picture of shared data is only good for now, so it stays in memory.
    const passing = /no-store/i.test(response.headers.get("cache-control") ?? "");
    return (passing ? undefined : keepCover(library, artifact, picture.bytes)) ?? inMemory(picture);
  });
}

/** Versions whose icon the server cannot draw or does not show to this account. It would say the same again. */
const without = new Set<string>();

/** The same for an artifact's own icon. The server draws it anew as a PNG, whatever the author's file was. */
export async function loadIcon(library: Library, artifact: Artifact, signal: AbortSignal) {
  const { slug, icon } = artifact, key = `${library.id} ${slug} ${icon}`;
  if (!icon || without.has(key)) return;
  return within(20_000, signal, async stop => {
    const response = await fetchFor(library.id)(`${library.baseUrl}/api/icons/${encodeURIComponent(slug)}?v=${encodeURIComponent(icon)}`, { signal: stop });
    if (response.status === 404) without.add(key);
    if (response.headers.get("x-icon-version") !== icon) return;
    const picture = await readPicture(response, iconSize);
    return picture?.type === "image/png" ? keepIcon(library, artifact, picture.bytes) ?? inMemory(picture) : undefined;
  });
}

export function base64(bytes: Uint8Array) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text);
}
