import { z } from "zod";
import { recordAdminAction, requireAdmin, requireAdminWrite } from "@/lib/admin";
import { checkRateLimit } from "@/lib/ratelimit";
import { createTagGroup, listTagGroups, removeTagGroup } from "@/lib/tags";
import { errorResponse, json } from "@/lib/api-http";

const body = z.object({ name: z.string().max(100), label: z.string().max(100).optional() });

export async function GET(request: Request): Promise<Response> {
  try {
    checkRateLimit(request);
    await requireAdmin(request);
    return json({ groups: await listTagGroups() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    checkRateLimit(request);
    const actor = await requireAdminWrite(request);
    const input = body.parse(await request.json());
    const group = await createTagGroup(input.name, input.label);
    await recordAdminAction(request, actor, "tags.group_create", { kind: "system", id: "tags" }, `${group.name} (${group.label})`);
    return json({ group, groups: await listTagGroups() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    checkRateLimit(request);
    const actor = await requireAdminWrite(request);
    const name = new URL(request.url).searchParams.get("name") ?? "";
    if (!(await removeTagGroup(name))) return json({ error: "tag group not found" }, 404);
    await recordAdminAction(request, actor, "tags.group_remove", { kind: "system", id: "tags" }, name);
    return json({ groups: await listTagGroups() });
  } catch (error) {
    return errorResponse(error);
  }
}
