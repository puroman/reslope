import { RETRIEVAL_ERROR_HINTS, RETRIEVAL_NOTICE, formatLocator, type ReadAnswer, type RetrievalError } from "@reslope/contracts/retrieval";
import { errorResponse, json, privateJson } from "@/lib/api-http";
import { projectStatus } from "@/lib/artifact-status";
import { EditForbiddenError } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { BadRequestError } from "@/lib/errors";
import { requestBase } from "@/lib/public-base";
import { checkRateLimit } from "@/lib/ratelimit";
import { beyondEnd, MAX_WHOLE_FILE_BYTES, readSource, readStart, type ReadStart, type TextPage } from "@/lib/reading/text";
import { getReadableView } from "@/lib/read-view";
import { extractedFiles } from "@/lib/retrieval/content-index";
import { hash6Of, sliceWholeText } from "@/lib/retrieval/read";
import { getStorage, safeRelativePath } from "@/lib/storage";
import type { Session, Site, Version } from "@/lib/types";
import { mayReadSourceText } from "./extracted-text-access";

interface View { site: Site; version: Version; session: Session | null }
type From<Kind> = Extract<ReadStart, { from: Kind }>;
type Page = TextPage & Pick<ReadAnswer, "truncated" | "changed" | "outline"> & { file: string | null };

const callOf = ({ site, version }: View, { maxChars }: ReadStart) => ({ slug: site.slug, version_id: version.id, max_chars: maxChars });
const storageMode = (version: Version) => version.packageMeta ? "package" : "website";

/** An original file, for callers who may also export the source. */
async function sourcePage(request: Request, view: View, start: From<"source">): Promise<Page | Response> {
  const { site, version, session } = view, call = callOf(view, start), mode = storageMode(version);
  try {
    await requirePermission(request, site, "site.source.export", session);
  } catch (error) {
    if (!(error instanceof EditForbiddenError)) throw error;
    return privateJson({
      code: "source_access_required", message: "Source access is required to read original files.",
      hint: RETRIEVAL_ERROR_HINTS.source_access_required, next: { op: "read", args: call },
    } satisfies RetrievalError, 403);
  }
  let file: string;
  try {
    file = safeRelativePath(start.path, mode);
  } catch (error) {
    if (!(error instanceof BadRequestError)) throw error;
    return json({ error: "file not found" }, 404);
  }
  const storage = getStorage(mode);
  if (!(await storage.list(site.id, version.id)).includes(file)) return json({ error: `file not found: ${file}` }, 404);
  const page = await readSource(file, {
    size: () => storage.sizeOf(site.id, version.id, file),
    range: (from, to) => storage.readRange(site.id, version.id, file, from, to),
  }, start.byte, start.maxChars);
  if (page === "not_text") return json({ error: "not a text file; download it from the site instead", code: "not_text" }, 415);
  if (page === "too_large") return json({ error: `file too large to return as text (over ${MAX_WHOLE_FILE_BYTES} bytes)` }, 413);
  if ("beyond" in page) return privateJson(beyondEnd(page.beyond, { ...call, file }), 400);
  return { ...page, file };
}

/** The text extracted for search: one entry when the locator names one, the whole artifact otherwise. */
async function extractedPage(request: Request, view: View, start: From<"text">): Promise<Page | Response> {
  const { site, version, session } = view, { char, at: asked } = start;
  if (asked?.path) safeRelativePath(asked.path, storageMode(version));
  const wanted = asked && (asked.path || asked.kind !== "file") ? asked : undefined;
  const files = await extractedFiles(site, version, await mayReadSourceText(request, site, session), wanted);
  const [entry] = wanted ? files : [];
  if (wanted && !entry) return privateJson({ error: "extracted text not found" }, 404);
  const parts = entry ? [entry] : files.filter(part => part.kind !== "meta");
  const whole = entry?.body ?? parts.map(part => part.body).filter(Boolean).join("\n\n");
  if (char > whole.length) return privateJson(beyondEnd(whole.length, callOf(view, start), asked), 400);

  const page = sliceWholeText(whole, char, start.maxChars);
  const hash6 = entry?.hash.slice(0, 6) ?? hash6Of(whole);
  const locate = (chars: number) => formatLocator({ scope: "text", kind: entry?.kind ?? "file", path: entry?.path ?? "", hash6, chars });
  return {
    file: null, text: page.text, total: whole.length, at: locate(page.start), next: page.nextOffset === null ? null : locate(page.nextOffset),
    truncated: parts.some(part => part.truncated) || undefined,
    changed: asked && asked.hash6 !== hash6 || undefined,
    outline: entry || char ? undefined : files.map(part => ({
      file: part.path, source: part.kind, chars: part.body.length, truncated: part.truncated || undefined,
    })),
  };
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    checkRateLimit(request);
    const { slug } = await context.params;
    const view = await getReadableView(request, slug, { versionAlias: true });
    if (view && !view.readable && view.site.takenDownAt) return json({ error: "This site has been taken down by an administrator", code: "taken_down" }, 410);
    if (!view?.readable) return json({ error: "site not found" }, 404);
    const { site, version, session } = view;
    const start = readStart(new URL(request.url).searchParams);
    const page = start.from === "source" ? await sourcePage(request, view, start) : await extractedPage(request, view, start);
    if (page instanceof Response) return page;
    const { file, text, at, next, total, truncated, changed, outline } = page;
    return privateJson({
      notice: RETRIEVAL_NOTICE,
      url: `${requestBase(request)}/s/${encodeURIComponent(site.slug)}?version=${encodeURIComponent(version.id)}`,
      versionId: version.id, text, at, total, next: next ?? undefined,
      truncated: truncated || next !== null || undefined, changed, outline,
      slug: site.slug, title: site.title, kind: site.kind, file, chars: total,
      status: await projectStatus(request, site, session, version.id),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
