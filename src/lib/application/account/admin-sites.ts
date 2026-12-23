import { z } from "zod";
import { requireAdmin } from "../../admin";
import { errorResponse, json } from "../../api-http";
import { listSitesAdmin } from "../../db-admin";
import { checkRateLimit } from "../../ratelimit";
import { adminSite } from "./admin-site-shape";

const text = (size: number) => z.string().trim().max(size).default("");
const query = z.object({
  q: text(200), owner: text(100), anonymous: z.enum(["1", "0", ""]).default(""),
  state: z.enum(["live", "taken_down", "deleted"]).default("live"),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});

async function page(request: Request) {
  checkRateLimit(request);
  await requireAdmin(request);
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const { owner, anonymous, ...options } = query.parse(params);
  const { total, rows } = await listSitesAdmin({ ...options, ownerId: owner || null, anonymousOnly: anonymous === "1" });
  return json({ sites: rows.map(adminSite), total, limit: options.limit, offset: options.offset });
}

export const GET = (request: Request) => page(request).catch(errorResponse);
