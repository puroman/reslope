// GET /api/preview/:slug/:path* sends an artifact's bytes. The first segment may carry an access
// key, `<slug>~<key>`, because a sandboxed page sends no cookies with its own requests.
import { config } from "@/lib/config";
import { servePreviewFile } from "@/lib/preview";
import { authorizePreview, previewReaderBinding } from "@/lib/preview-access";
import { previewBaseHref, splitSlugKey } from "@/lib/preview-key";
import { requestBase } from "@/lib/public-base";
import { couldReadSite } from "@/lib/share";
import { getSiteView } from "@/lib/sites";
import { FRAME_CONTROL, thumbnailFrameScript } from "@/lib/thumbnail-frame";
import type { Site } from "@/lib/types";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { RASTER_PREVIEW_HEADER, rasterMediaType } from "@reslope/contracts/raster-image";

const { readerBindingParam } = dataRuntimeProtocol;
const VERSION = "__artifact_version", SHARE = "__artifact_share", IMAGE = "__artifact_image", RASTER = "?__artifact_raster=1";
/** Controls that say who reads what. They end at the redirect to an address with a key. */
const IDENTITY = [VERSION, SHARE, IMAGE, readerBindingParam], ENTRY_IDENTITY = ["v", "share", "t", "comment-image", "thumb"];
const DISPLAY = ["__artifact_inline", "__artifact_listing", "__artifact_thumb", "__artifact_download"];
const PAGE_DESTINATIONS = ["document", "iframe", "frame", "object", "embed"];

/** Drops our own parameters and keeps the artifact's exactly as they were written. */
function artifactQuery(search: string, controls: string[], added: string[] = []): string {
  const kept = search.slice(1).split("&").filter(field => field && !controls.some(name => new URLSearchParams(`&${field}`).has(name)));
  const query = [...kept, ...added].join("&");
  return query && `?${query}`;
}

type Context = { params: Promise<{ slug: string; path?: string[] }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { slug, path = [] } = await context.params;
    return await open(request, slug, path);
  } catch (error) {
    console.error("[preview] unexpected error:", error);
    return new Response(null, { status: 500 });
  }
}

async function open(request: Request, segment: string, path: string[]): Promise<Response> {
  const url = new URL(request.url), query = url.searchParams, header = (name: string) => request.headers.get(name);
  const refuse = (status: number, body: string | null) => new Response(body, { status, headers: { "cache-control": "no-store" } });
  const { slug, key: pathKey } = splitSlugKey(segment);
  const raster = !pathKey && query.get("__artifact_raster") === "1", key = raster ? header(RASTER_PREVIEW_HEADER) : pathKey;
  if (raster && !(key && path.length && rasterMediaType(path.at(-1)!) && url.search === RASTER)) return refuse(404, null);

  // Only the entry address, without a key, takes short names. Elsewhere they belong to the artifact.
  const entry = !key && !path.length, on = (name: string, short?: string) => query.get(name) === "1" || (entry && short !== undefined && query.get(short) === "1");
  const image = on(IMAGE, "comment-image"), thumbnail = on("__artifact_thumb", "thumb"), download = on("__artifact_download");
  const destination = header("sec-fetch-dest") ?? "";
  const binding = !key && !thumbnail && !download && ["iframe", "frame"].includes(destination) && query.has(VERSION)
    ? previewReaderBinding(query.get(readerBindingParam)) : undefined;

  const asked = new URL(url);
  if (!entry) asked.search = "";
  if (!key) for (const [control, name] of [[VERSION, "v"], [SHARE, "share"]]) if (query.has(control)) asked.searchParams.set(name, query.get(control)!);
  const view = await getSiteView(slug);
  const visitor = new Request(asked, { headers: request.headers }), authorize = (site: Site) => authorizePreview(visitor, site, key, raster, binding);
  const access = view && await authorize(view.site);
  if (!access) {
    const removed = view?.site.takenDownAt && (await couldReadSite(visitor, view.site) || (key && await authorize({ ...view.site, takenDownAt: null })));
    return refuse(removed ? 410 : 404, thumbnail ? null : "not found");
  }

  const root = previewBaseHref(slug, access.key), identity = entry ? [...IDENTITY, ...ENTRY_IDENTITY] : IDENTITY;
  if (!key && asked.searchParams.has("share")) {
    // An artifact can read its own address, so the link's token must not be in it.
    const location = root + path.map(encodeURIComponent).join("/") + artifactQuery(url.search, identity, [...image ? [`${IMAGE}=1`] : [], ...thumbnail ? ["__artifact_thumb=1"] : []]);
    return new Response(null, { status: 307, headers: { location, "cache-control": "private, no-store" } });
  }
  const reader = new URL(access.thumbnailRenderer && config.thumbnailSourceUrl || requestBase(request)).origin;
  // A link in the frame of an app opens a picture there in its natural size, and the app cannot reach into the frame. A drawing can have
  // scripts of its own, so it stays as it is.
  const linked = access.forApp && !download && ["iframe", "frame"].includes(destination) && rasterMediaType(path.at(-1) ?? "") !== undefined;
  const file = await servePreviewFile(slug, path, {
    versionId: access.versionId, root, reader, image: image || linked, download, thumbnail, raster,
    listing: on("__artifact_listing"),
    navigation: PAGE_DESTINATIONS.includes(destination), inlinePdf: on("__artifact_inline"),
    gallery: !thumbnail && on("__artifact_gallery") && Boolean(access.sessionId),
    forApp: access.forApp,
    readerBinding: thumbnail || download ? undefined : access.readerBinding,
    captureScript: on(FRAME_CONTROL) ? thumbnailFrameScript(access.thumbnailRenderer && access.readerBinding ? reader : undefined) : undefined,
    range: header("range"), ifRange: header("if-range"), ifNoneMatch: header("if-none-match"),
  });
  const headers = new Headers({ ...file.headers, vary: "Sec-Fetch-Dest" });
  if (file.status === 307) headers.set("location", file.headers.location + artifactQuery(url.search, [...identity, ...DISPLAY]));
  // Pictures and videos with a version tag may be kept, but the browser asks again before it uses them.
  if (access.key && !file.headers.etag) headers.set("cache-control", "private, no-store");
  if (!config.indexingEnabled) headers.set("x-robots-tag", "noindex, nofollow");
  return new Response(file.status === 304 ? null : file.body as BodyInit, { status: file.status, headers });
}
