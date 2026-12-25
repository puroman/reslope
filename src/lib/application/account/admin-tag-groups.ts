import { z } from "zod";
import { adminChange, recordAdminAction, requireAdmin, requireAdminWrite } from "@/lib/admin";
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
    await requireAdminWrite(request);
    const input = body.parse(await request.json());
    const group = await adminChange(request, async (_, actor) => {
      const added = await createTagGroup(input.name, input.label);
      await recordAdminAction(request, actor, "tags.group_create", { kind: "system", id: "tags" }, `${added.name} (${added.label})`);
      return added;
    });
    return json({ group, groups: await listTagGroups() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    checkRateLimit(request);
    await requireAdminWrite(request);
    const name = new URL(request.url).searchParams.get("name") ?? "";
    const removed = await adminChange(request, async (_, actor) => {
      if (!await removeTagGroup(name)) return false;
      await recordAdminAction(request, actor, "tags.group_remove", { kind: "system", id: "tags" }, name);
      return true;
    });
    if (!removed) return json({ error: "tag group not found" }, 404);
    return json({ groups: await listTagGroups() });
  } catch (error) {
    return errorResponse(error);
  }
}
