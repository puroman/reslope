import { errorResponse, json } from "@/lib/api-http";
import { readablePackageJob, retryPackageJob } from "@/lib/package-jobs";
import { assertMutationOrigin } from "@/lib/request-auth";
import { ownerKeyFor } from "@/lib/upload-session";

export async function POST(request: Request, context: { params: Promise<{ versionId: string }> }): Promise<Response> {
  try {
    await assertMutationOrigin(request);
    const { versionId } = await context.params;
    const job = await retryPackageJob(versionId, await ownerKeyFor(request));
    return job ? json(await readablePackageJob(request, job), 202) : json({ error: "Upload not found or expired" }, 404);
  } catch (error) { return errorResponse(error); }
}
