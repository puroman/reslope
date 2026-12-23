import { randomBytes } from "node:crypto";
import { DATA_BATCH_MAX_BYTES, parseDocumentPath } from "@reslope/contracts/artifact-data";
import { dataReadRequest, type ArtifactDataDocument } from "@reslope/contracts/artifact-data-http";
import type { RuntimeDocument } from "@reslope/contracts/artifact-data-runtime";
import { privateJson, readBodyWithinUploadLimit } from "@/lib/api-http";
import { respondArtifactDataError } from "@/lib/application/artifact-data";
import { createDataPolicy } from "@/lib/data/policy";
import { getDataStore } from "@/lib/data/store";
import { previewBaseHref, splitSlugKey } from "@/lib/preview-key";
import { checkRateLimit } from "@/lib/ratelimit";
import { thumbnailDataAdmission } from "@/lib/thumbnail-grant";
import { FRAME_CONTROL } from "@/lib/thumbnail-frame";
import { thumbnailHostHtml } from "@/lib/thumbnail-host";

function runtimeDocument({ path, data, version, created_at, updated_at }: ArtifactDataDocument): RuntimeDocument {
  return { path, data, version, created_at, updated_at };
}

const hidden = () => new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });

export async function thumbnailRender(request: Request, segment: string): Promise<Response> {
  try {
    const { slug, key } = splitSlugKey(segment);
    const admission = await thumbnailDataAdmission(slug, key);
    if (!admission) return hidden();
    if (request.method === "GET") {
      const url = new URL(request.url);
      const framed = url.searchParams.get(FRAME_CONTROL) === "1";
      const customEntry = url.searchParams.get("entry") === "preview";
      const frame = previewBaseHref(slug, key) + (customEntry ? "preview.html" : "") +
        (framed ? `?${FRAME_CONTROL}=1` : "");
      const nonce = randomBytes(18).toString("base64");
      return new Response(thumbnailHostHtml(frame, admission.binding, nonce), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "private, no-store",
          "content-security-policy": `default-src 'none'; frame-src 'self'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`,
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        },
      });
    }
    if (request.method !== "POST") return hidden();
    checkRateLimit(request, Date.now(), `thumbnail:data:${admission.site.id}`);
    const body = await readBodyWithinUploadLimit(request, DATA_BATCH_MAX_BYTES);
    const parsed = dataReadRequest.safeParse(await body.json().catch(() => null));
    if (!parsed.success || parsed.data.action === "profiles" ||
        parsed.data.as_level !== undefined || ("cursor" in parsed.data && parsed.data.cursor !== undefined)) {
      return privateJson({ code: "invalid_argument" }, 400);
    }
    const { served, current, site } = admission;
    const policy = createDataPolicy({
      served: served.capabilities, current: current.capabilities, viewer: { level: "view", viewerId: null },
    });
    const store = getDataStore();
    const context = { canRead: policy.canRead, cursorScope: `thumbnail:${served.id}` };
    const input = parsed.data;
    let result;
    if (input.action === "get") {
      const path = parseDocumentPath(input.path).path;
      const document = policy.canRead(path) ? await store.get(site.id, path) : null;
      result = document && runtimeDocument(document);
    } else {
      const { action, path, as_level: _level, ...options } = input;
      const page = action === "list" ? await store.list(site.id, path, options, context) :
        await store.query(site.id, path, options, context);
      result = { documents: page.documents.map(runtimeDocument) };
    }
    if (!await thumbnailDataAdmission(slug, key)) return hidden();
    return privateJson(result);
  } catch (error) {
    if (error instanceof TypeError) return privateJson({ code: "invalid_argument" }, 400);
    return respondArtifactDataError(error);
  }
}
