import { DEFAULT_RETRIEVAL_BUDGETS, grepRequestSchema, RETRIEVAL_LIMITS as limits, RETRIEVAL_NOTICE, type GrepRequest } from "@reslope/contracts/retrieval";
import { normalizeTag } from "@reslope/contracts/tag-format";
import { BadRequestError } from "../errors";

function number(params: URLSearchParams, name: string, min: number, max: number, digits = true) {
  const text = params.get(name);
  if (text === null) return;
  const n = Number(text);
  if (Number.isInteger(n) && n >= min && n <= max && (!digits || /^\d+$/.test(text))) return n;
  throw new BadRequestError(`${name} must be an integer from ${min} to ${max}`);
}

export function keywords(params: URLSearchParams) {
  const q = params.get("q")?.trim() ?? "";
  const tags = Array.from(new Set(params.getAll("tag").map(normalizeTag).filter(tag => tag !== null))).slice(0, 10);
  if (!(tags.length || q)) throw new BadRequestError("q or tag is required");
  if (q.length > 200) throw new BadRequestError("q is too long (at most 200 characters)");
  const limit = number(params, "limit", 1, 50, false) ?? 10;
  return { q, tags, limit };
}

export function windowFor(params: URLSearchParams, input: ReturnType<typeof keywords>, digest: (text: string) => string) {
  const { q, limit, tags } = input;
  const filters = { includeDrafts: params.get("include_drafts") === "1", activeOnly: params.get("active_only") === "1" };
  const passages = number(params, "passages", 0, limits.maxFindPassages) ?? limits.defaultFindPassages;
  const budget = number(params, "max_chars", limits.minFindChars, limits.maxReadChars) ?? DEFAULT_RETRIEVAL_BUDGETS.findChars;
  const key = digest(JSON.stringify([q, tags, limit, filters, passages])).slice(0, 16);
  const cursor = params.get("cursor");
  let offset = 0;
  if (cursor !== null) {
    const [index, token] = cursor.split(".");
    if (!/^\d{1,2}\.[\w-]{16}$/.test(cursor) || token !== key || Number(index) >= 60)
      throw new BadRequestError("Invalid find cursor. Keep the same query, tags, limit and passages.");
    if (!q) throw new BadRequestError("Keyword search cursor requires q");
    offset = Number(index);
  }

  function answer<T>(page: T[], count: number) {
    const envelope = (size: number) => ({
      scope: "discoverable", query: q, ...(tags.length && { tags }), notice: RETRIEVAL_NOTICE,
      results: page.slice(0, size), next: q && size < count ? `${offset + size}.${key}` : undefined, omitted: count - size || undefined,
    });
    if (!q) return envelope(page.length);
    let size = 0;
    while (size < page.length && JSON.stringify(envelope(size + 1)).length <= budget) size++;
    if (!size && count) throw new BadRequestError("max_chars cannot fit the next result. Increase it or search again with fewer passages.");
    return envelope(size);
  }
  return { filters, passages, offset: q ? offset : undefined, answer };
}

export function grepOptions(params: URLSearchParams, slug: string, version_id: string): GrepRequest {
  const q = params.get("q") ?? "";
  if (q.length > limits.maxPatternChars) throw new BadRequestError("Grep pattern is too long");
  const mode = params.get("in") ?? "text";
  if (mode !== "source" && mode !== "text") throw new BadRequestError("in must be text or source");
  const sensitive = number(params, "case", 0, 1);
  const cursor = params.get("cursor") ?? undefined;
  if (cursor === "" || (cursor?.length ?? 0) > grepRequestSchema.properties.cursor.maxLength)
    throw new BadRequestError("Invalid grep cursor");
  return { slug, q, in: mode, case: sensitive == null ? undefined : !!sensitive, cursor, version_id,
    context: number(params, "context", 0, limits.maxGrepContext), limit: number(params, "limit", 1, limits.maxGrepLimit),
    max_chars: number(params, "max_chars", limits.minGrepChars, limits.maxGrepChars) };
}

export const versionUrl = (base: string, slug: string, version: string) =>
  `${base}/s/${encodeURIComponent(slug)}?version=${encodeURIComponent(version)}`;
