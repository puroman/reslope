import { requireAdmin } from "@/lib/admin";
import { checkRateLimit } from "@/lib/ratelimit";
import { adminOverview, listAdminLog } from "@/lib/db-admin";
import { describeRuntime } from "@/lib/runtime";
import { errorResponse, json } from "@/lib/api-http";

export async function GET(request: Request): Promise<Response> {
  try {
    checkRateLimit(request); // rate limit: these queries are expensive
    await requireAdmin(request);
    const [overview, recent] = await Promise.all([adminOverview(), listAdminLog({ limit: 20 })]);
    return json({ overview, runtime: describeRuntime(), recent });
  } catch (error) {
    return errorResponse(error);
  }
}
