import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { checkRateLimit } from "@/lib/ratelimit";
import { listAdminLog } from "@/lib/db-admin";
import { errorResponse, json } from "@/lib/api-http";

const query = z.object({ target: z.string().trim().max(100).default(""), limit: z.coerce.number().int().min(1).max(500).default(100) });

export async function GET(request: Request): Promise<Response> {
  try {
    checkRateLimit(request); // rate limit: these queries are expensive
    await requireAdmin(request);
    const p = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    return json({ entries: await listAdminLog({ targetId: p.target || null, limit: p.limit }) });
  } catch (error) {
    return errorResponse(error);
  }
}
