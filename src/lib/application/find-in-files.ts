import { RETRIEVAL_ERROR_HINTS, RETRIEVAL_LIMITS, type GrepRequest, type RetrievalError } from "@reslope/contracts/retrieval";
import { privateJson, errorResponse } from "@/lib/api-http";
import { EditForbiddenError } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { grepOptions, versionUrl } from "@/lib/catalog/queries";
import { previewSecret } from "@/lib/preview-secret";
import { requestBase } from "@/lib/public-base";
import { checkRateLimit } from "@/lib/ratelimit";
import { getReadableView } from "@/lib/read-view";
import { extractedFiles } from "@/lib/retrieval/content-index";
import { grepArtifact } from "@/lib/retrieval/grep";
import { getStorage } from "@/lib/storage";
import { safeRelativePath } from "@/lib/storage/rules/paths";
import { mayReadSourceText } from "./extracted-text-access";

type View = Extract<Awaited<ReturnType<typeof getReadableView>>, { readable: true }>;
const format = ({ version }: View) => version.packageMeta ? "package" : "website";

async function originals(view: View) {
  const { site, version } = view;
  const mode = format(view);
  const files = getStorage(mode);
  const paths = version.packageMeta?.files.map(entry => entry.path) ?? await files.list(site.id, version.id);
  return { files: paths, read: (path: string, from: number, to: number) =>
    files.readRange(site.id, version.id, safeRelativePath(path, mode), from, to) };
}

function retry(args: GrepRequest, code: "pattern_too_short" | "source_access_required") {
  const denied = code === "source_access_required";
  const message = denied ? "Source access is required to search original files." : "Grep requires at least two characters.";
  const change = denied ? { in: "text" as const } : { q: "<pattern>" };
  const next = { op: "grep" as const, args: { ...args, ...change, cursor: undefined } };
  return privateJson({ code, message, hint: RETRIEVAL_ERROR_HINTS[code], next } satisfies RetrievalError, denied ? 403 : 400);
}

async function search(request: Request, slug: string) {
  const view = await getReadableView(request, slug);
  if (!view?.readable) return view?.site.takenDownAt
    ? privateJson({ error: "This site has been taken down by an administrator", code: "taken_down" }, 410)
    : privateJson({ error: "site not found" }, 404);
  const { site, version, session } = view;
  const versionId = version.id;
  const { searchParams } = new URL(request.url);
  const args = grepOptions(searchParams, slug, versionId);
  if (args.in === "source") {
    try { await requirePermission(request, site, "site.source.export", session); }
    catch (error) {
      if (error instanceof EditForbiddenError) return retry(args, "source_access_required");
      throw error;
    }
  }
  const file = searchParams.get("file");
  if (file !== null) args.file = safeRelativePath(file, format(view));
  if (Array.from(args.q).length < RETRIEVAL_LIMITS.minPatternChars) return retry(args, "pattern_too_short");
  const url = versionUrl(requestBase(request), slug, versionId);
  const input = args.in === "source" ? await originals(view)
    : await extractedFiles(site, version, await mayReadSourceText(request, site, session));
  return privateJson(await grepArtifact({ slug, url, versionId }, args, input, async () => (await previewSecret()).secret));
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    checkRateLimit(request);
    return await search(request, (await params).slug);
  } catch (error) {
    const failure = errorResponse(error);
    failure.headers.set("cache-control", "private, no-store");
    return failure;
  }
}
