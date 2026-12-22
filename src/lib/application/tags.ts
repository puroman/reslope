import { checkRateLimit } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";
import { readTagCatalog } from "@/lib/tags";
import { errorResponse, json } from "@/lib/api-http";

export async function GET(request: Request): Promise<Response> {
  try {
    checkRateLimit(request);
    const session = await resolveSession(request);
    return json(await readTagCatalog(session?.userId ?? null));
  } catch (error) {
    return errorResponse(error);
  }
}
