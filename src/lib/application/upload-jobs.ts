import { errorResponse, json } from "@/lib/api-http";
import { assertPresentedBearerAlive, AuthError } from "@/lib/auth";
import { listPackageJobs, readablePackageJob } from "@/lib/package-jobs";
import { resolveSession } from "@/lib/session";
import { ownerKeyFor } from "@/lib/upload-session";

export async function withUploadOwner(request: Request, list: (owner: string | null) => Promise<Response>) {
  try {
    await assertPresentedBearerAlive(request, await resolveSession(request));
    const owner = await ownerKeyFor(request);
    const expected = request.headers.get("x-reslope-account");
    if (expected !== null && expected !== (owner?.startsWith("u:") ? owner.slice(2) : "anonymous")) {
      return json({ error: "The signed-in account changed. Reload to see your upload tasks." }, 409);
    }
    return await list(owner);
  } catch (error) { return errorResponse(error); }
}

export function GET(request: Request) {
  return withUploadOwner(request, async owner => {
    const jobs = await listPackageJobs(owner);
    // Leaves out a job whose artifact is gone or no longer readable.
    const readable = await Promise.all(jobs.map(job => readablePackageJob(request, job).catch(error => {
      if (error instanceof AuthError) throw error;
      return null;
    })));
    return json({ jobs: readable.filter(Boolean) });
  });
}
