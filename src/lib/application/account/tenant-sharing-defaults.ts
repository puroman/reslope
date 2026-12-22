import { errorResponse, privateJson } from "@/lib/api-http";
import { sharingPolicySchema } from "@/lib/application/sharing-input";
import { getSharingPreference, setSharingPreference } from "./sharing-preferences";

type Context = { params: Promise<{ tenantId: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    return privateJson(await getSharingPreference(request, (await context.params).tenantId, true));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const { tenantId } = await context.params;
    return privateJson(await setSharingPreference(request, tenantId, sharingPolicySchema.parse(await request.json()), true));
  } catch (error) {
    return errorResponse(error);
  }
}
