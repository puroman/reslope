import { z } from "zod";
import { requireAdmin, requireAdminWrite, recordAdminAction } from "../../admin";
import { errorResponse, json } from "../../api-http";
import { checkRateLimit } from "../../ratelimit";
import { saveSettings, describeSettings } from "../../settings";

const value = z.union([z.string(), z.number(), z.null()]);
const input = z.object({ values: z.record(z.string(), value) });

async function settings(request: Request, save: boolean) {
  checkRateLimit(request);
  if (!save) {
    await requireAdmin(request);
    return json({ settings: await describeSettings() });
  }
  const admin = await requireAdminWrite(request);
  const { values } = input.parse(await request.json());
  // Runs inside the transaction that saves the values: whoever may no longer change them undoes it.
  const audit = async (summary: string) => recordAdminAction(request, await requireAdminWrite(request), "settings.update", { kind: "system", id: "settings" }, summary);
  const changed = await saveSettings(values, admin.userId, audit);
  return json({ settings: await describeSettings(), changed });
}

export const GET = (request: Request) => settings(request, false).catch(errorResponse);
export const PUT = (request: Request) => settings(request, true).catch(errorResponse);
