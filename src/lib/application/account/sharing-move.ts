import { z } from "zod";
import { errorResponse, privateJson } from "@/lib/api-http";
import { moveSharing } from "./sharing-scopes";

const moveSchema = z.object({ slugs: z.array(z.string().min(1)).min(1).max(100), folderId: z.string().nullable(), confirmation: z.string().optional() }).strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const { slugs, folderId, confirmation } = moveSchema.parse(await request.json());
    return privateJson(await moveSharing(request, slugs, folderId, confirmation));
  } catch (error) {
    return errorResponse(error);
  }
}
